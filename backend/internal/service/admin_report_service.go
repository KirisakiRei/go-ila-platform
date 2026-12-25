package service

import (
	"context"
	"fmt"
	"math"
	"strconv"
	"time"

	"ila/backend/internal/audit"
	"ila/backend/internal/dto"
	"ila/backend/internal/export"
	"ila/backend/internal/pagination"
	"ila/backend/internal/repository"
	"ila/backend/pkg/apperror"
)

// AdminReportService menyajikan laporan bisnis dan operasional.
//
// Prinsip: pendapatan hanya menghitung invoice lunas berbayar, refund dikurangkan
// terpisah, dan seluruh agregasi harian menggunakan zona waktu WIB.
type AdminReportService interface {
	Revenue(ctx context.Context, from, to string) (*dto.RevenueReport, error)
	Customers(ctx context.Context, from, to string) (*dto.CustomerReport, error)
	Coupons(ctx context.Context, from, to string) (*dto.CouponReport, error)
	Operations(ctx context.Context, from, to string) (*dto.OperationReport, error)
	// Export mengunduh laporan bisnis sebagai CSV. kind: revenue, customers, coupons.
	Export(ctx context.Context, actor AdminActor, kind, from, to string) (*PositionExport, error)
}

type adminReportService struct {
	store reportStore
	now   func() time.Time
	audit AdminAudit
}

type reportStore interface {
	Revenue(ctx context.Context, from, to time.Time) (repository.RevenueSummary, error)
	CustomerSummary(ctx context.Context, from, to, now time.Time) (repository.CustomerRow, error)
	CouponUsage(ctx context.Context, from, to time.Time) ([]repository.CouponUsageRow, error)
	ExecutionSummary(ctx context.Context, from, to time.Time) (repository.ExecutionRow, error)
	NotificationSummary(ctx context.Context, from, to time.Time) (repository.NotificationRow, error)
}

// NewAdminReportService merangkai laporan.
func NewAdminReportService(store reportStore, recorder AdminAudit) AdminReportService {
	return &adminReportService{
		store: store,
		now:   func() time.Time { return time.Now().UTC() },
		audit: recorder,
	}
}

// reportRange membaca rentang tanggal WIB; bawaan 30 hari terakhir.
func (s *adminReportService) reportRange(from, to string) (time.Time, time.Time, error) {
	params, err := pagination.Build(pagination.Request{
		From: from, To: to,
		AllowedSort:      map[string]string{"created_at": "created_at"},
		DefaultSort:      "created_at",
		RequireRange:     true,
		DefaultRangeDays: 30,
		Now:              s.now(),
	})
	if err != nil {
		return time.Time{}, time.Time{}, err
	}
	start := *params.From
	end := s.now()
	if params.To != nil {
		end = *params.To
	}
	return start, end, nil
}

func (s *adminReportService) Revenue(ctx context.Context, from, to string) (*dto.RevenueReport, error) {
	start, end, err := s.reportRange(from, to)
	if err != nil {
		return nil, err
	}
	sum, err := s.store.Revenue(ctx, start, end)
	if err != nil {
		return nil, err
	}

	daily := make([]dto.RevenueDay, 0, len(sum.Daily))
	for _, row := range sum.Daily {
		daily = append(daily, dto.RevenueDay{
			Date:           row.Date,
			PaidUSDCents:   row.PaidUSDCents,
			RefundUSDCents: row.RefundUSDCents,
			NetUSDCents:    row.PaidUSDCents - row.RefundUSDCents,
			Count:          row.Count,
		})
	}
	byPlan := make([]dto.RevenuePlanRow, 0, len(sum.ByPlan))
	for _, p := range sum.ByPlan {
		byPlan = append(byPlan, dto.RevenuePlanRow{
			PlanCode:     p.PlanCode,
			Count:        p.Count,
			PaidUSDCents: p.PaidUSDCents,
			TotalIDR:     p.TotalIDR,
		})
	}
	byAction := make([]dto.RevenueActionRow, 0, len(sum.ByAction))
	for _, a := range sum.ByAction {
		byAction = append(byAction, dto.RevenueActionRow{
			Action:       a.Action,
			Count:        a.Count,
			PaidUSDCents: a.PaidUSDCents,
		})
	}
	byRail := make([]dto.RevenueRailRow, 0, len(sum.ByRail))
	for _, rl := range sum.ByRail {
		byRail = append(byRail, dto.RevenueRailRow{
			Rail:         rl.Rail,
			Count:        rl.Count,
			PaidUSDCents: rl.PaidUSDCents,
			TotalIDR:     rl.TotalIDR,
		})
	}

	return &dto.RevenueReport{
		From:             dto.NewTimePair(start),
		To:               dto.NewTimePair(end),
		GrossUSDCents:    sum.GrossUSDCents,
		RefundUSDCents:   sum.RefundUSDCents,
		NetUSDCents:      sum.GrossUSDCents - sum.RefundUSDCents,
		GrossIDR:         sum.GrossIDR,
		RefundIDR:        sum.RefundIDR,
		NetIDR:           sum.GrossIDR - sum.RefundIDR,
		PaidInvoiceCount: sum.PaidInvoiceCount,
		FreePromoCount:   sum.FreePromoCount,
		Daily:            daily,
		ByPlan:           byPlan,
		ByAction:         byAction,
		ByRail:           byRail,
	}, nil
}

func (s *adminReportService) Customers(ctx context.Context, from, to string) (*dto.CustomerReport, error) {
	start, end, err := s.reportRange(from, to)
	if err != nil {
		return nil, err
	}
	row, err := s.store.CustomerSummary(ctx, start, end, s.now())
	if err != nil {
		return nil, err
	}

	tiers := make([]dto.TierBreakdownItem, 0, len(row.TierBreakdown))
	for _, item := range row.TierBreakdown {
		tiers = append(tiers, dto.TierBreakdownItem{
			Tier:           item.Tier,
			Total:          item.Total,
			BillingActive:  item.BillingActive,
			InviteOrManual: item.InviteOrManual,
		})
	}

	denom := row.SubActive + row.SubGrace + row.SubNotRenewed
	churnRate := 0.0
	if denom > 0 {
		churnRate = math.Round((float64(row.SubNotRenewed)/float64(denom))*1000) / 10
	}

	return &dto.CustomerReport{
		From:          dto.NewTimePair(start),
		To:            dto.NewTimePair(end),
		TotalUsers:    row.TotalUsers,
		NewUsers:      row.NewUsers,
		PaidUsers:     row.PaidUsers,
		Canceled:      row.Canceled,
		TrialStarted:  row.TrialStarted,
		TierBreakdown: tiers,
		Sources: dto.RegistrationSourceBreakdown{
			PreRegister:        row.PreRegister,
			PreRegisterClaimed: row.PreRegisterClaimed,
			Invite:             row.InviteUsers,
			Public:             row.PublicUsers,
		},
		Subscriptions: dto.SubscriptionHealthBreakdown{
			Active:             row.SubActive,
			Scheduled:          row.SubScheduled,
			Grace:              row.SubGrace,
			ScheduledDowngrade: row.SubScheduledDown,
			NotRenewed:         row.SubNotRenewed,
			NotRenewedInPeriod: row.Canceled,
			ChurnRatePercent:   churnRate,
		},
	}, nil
}

func (s *adminReportService) Coupons(ctx context.Context, from, to string) (*dto.CouponReport, error) {
	start, end, err := s.reportRange(from, to)
	if err != nil {
		return nil, err
	}
	rows, err := s.store.CouponUsage(ctx, start, end)
	if err != nil {
		return nil, err
	}
	items := make([]dto.CouponUsageItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, dto.CouponUsageItem{
			Code:             row.Code,
			Uses:             row.Uses,
			FreeUses:         row.FreeUses,
			DiscountUSDCents: row.DiscountUSDCents,
		})
	}
	return &dto.CouponReport{From: dto.NewTimePair(start), To: dto.NewTimePair(end), Items: items}, nil
}

// Export mengunduh laporan bisnis sebagai CSV.
//
// Ekspor data uang selalu dicatat agar jejak "siapa membawa keluar angka
// pendapatan" bisa dipertanggungjawabkan.
func (s *adminReportService) Export(ctx context.Context, actor AdminActor, kind, from, to string) (*PositionExport, error) {
	builder := export.New(pagination.ExportMaxRows)
	var rows int

	switch kind {
	case "revenue":
		report, err := s.Revenue(ctx, from, to)
		if err != nil {
			return nil, err
		}
		if err := builder.Header("tanggal_wib", "dibayar_usd_cents", "refund_usd_cents", "bersih_usd_cents", "jumlah_invoice"); err != nil {
			return nil, err
		}
		for _, day := range report.Daily {
			if err := builder.Row(day.Date,
				strconv.FormatInt(day.PaidUSDCents, 10),
				strconv.FormatInt(day.RefundUSDCents, 10),
				strconv.FormatInt(day.NetUSDCents, 10),
				strconv.FormatInt(day.Count, 10),
			); err != nil {
				return nil, err
			}
		}
		if err := builder.Row("TOTAL",
			strconv.FormatInt(report.GrossUSDCents, 10),
			strconv.FormatInt(report.RefundUSDCents, 10),
			strconv.FormatInt(report.NetUSDCents, 10),
			strconv.FormatInt(report.PaidInvoiceCount, 10),
		); err != nil {
			return nil, err
		}

	case "customers":
		report, err := s.Customers(ctx, from, to)
		if err != nil {
			return nil, err
		}
		if err := builder.Header("metrik", "nilai"); err != nil {
			return nil, err
		}
		metrics := [][2]string{
			{"total_pengguna", strconv.FormatInt(report.TotalUsers, 10)},
			{"pendaftar_baru_periode", strconv.FormatInt(report.NewUsers, 10)},
			{"pengguna_berbayar_periode", strconv.FormatInt(report.PaidUsers, 10)},
			{"langganan_aktif", strconv.FormatInt(report.Subscriptions.Active, 10)},
			{"langganan_terjadwal", strconv.FormatInt(report.Subscriptions.Scheduled, 10)},
			{"langganan_masa_tenggang", strconv.FormatInt(report.Subscriptions.Grace, 10)},
			{"dijadwalkan_turun_paket", strconv.FormatInt(report.Subscriptions.ScheduledDowngrade, 10)},
			{"tidak_melanjutkan_total", strconv.FormatInt(report.Subscriptions.NotRenewed, 10)},
			{"tidak_melanjutkan_periode", strconv.FormatInt(report.Subscriptions.NotRenewedInPeriod, 10)},
			{"sumber_pre_register", strconv.FormatInt(report.Sources.PreRegister, 10)},
			{"sumber_pre_register_klaim", strconv.FormatInt(report.Sources.PreRegisterClaimed, 10)},
			{"sumber_undangan", strconv.FormatInt(report.Sources.Invite, 10)},
			{"sumber_publik", strconv.FormatInt(report.Sources.Public, 10)},
		}
		for _, t := range report.TierBreakdown {
			metrics = append(metrics, [2]string{"paket_" + t.Tier, strconv.FormatInt(t.Total, 10)})
		}
		for _, metric := range metrics {
			if err := builder.Row(metric[0], metric[1]); err != nil {
				return nil, err
			}
		}

	case "coupons":
		report, err := s.Coupons(ctx, from, to)
		if err != nil {
			return nil, err
		}
		if err := builder.Header("kode", "pemakaian", "klaim_gratis", "diskon_usd_cents"); err != nil {
			return nil, err
		}
		for _, item := range report.Items {
			if err := builder.Row(item.Code,
				strconv.FormatInt(item.Uses, 10),
				strconv.FormatInt(item.FreeUses, 10),
				strconv.FormatInt(item.DiscountUSDCents, 10),
			); err != nil {
				return nil, err
			}
		}

	default:
		return nil, fmt.Errorf("%w: jenis laporan harus revenue, customers, atau coupons", apperror.ErrBadRequest)
	}
	rows = builder.Rows()

	if s.audit != nil {
		if err := s.audit.Record(ctx, AuditEntry{
			ActorID: actor.ID, Action: audit.BusinessReportExport,
			TargetType: "report", TargetID: kind, RequestID: actor.RequestID,
			Reason: "mengekspor laporan bisnis " + kind,
		}); err != nil {
			return nil, err
		}
	}

	return &PositionExport{
		Filename: kind + "-" + time.Now().UTC().Format("20060102-150405") + ".csv",
		Content:  builder.Finished(),
		Rows:     rows,
	}, nil
}

func (s *adminReportService) Operations(ctx context.Context, from, to string) (*dto.OperationReport, error) {
	start, end, err := s.reportRange(from, to)
	if err != nil {
		return nil, err
	}
	exec, err := s.store.ExecutionSummary(ctx, start, end)
	if err != nil {
		return nil, err
	}
	notif, err := s.store.NotificationSummary(ctx, start, end)
	if err != nil {
		return nil, err
	}
	return &dto.OperationReport{
		From:                dto.NewTimePair(start),
		To:                  dto.NewTimePair(end),
		PositionsOpened:     exec.Total,
		PositionsClosed:     exec.Closed,
		PositionsDryRun:     exec.DryRun,
		NotificationsSent:   notif.Sent,
		NotificationsFailed: notif.Failed,
	}, nil
}
