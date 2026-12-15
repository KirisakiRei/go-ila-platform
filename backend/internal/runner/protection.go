package runner

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"

	"ila/backend/internal/broker"
	"ila/backend/internal/model"
)

// protectionRetryCooldown adalah jeda sebelum mencoba ulang aksi proteksi
// (Break Even / Partial Close) yang baru ditolak oleh broker, agar kegagalan
// stop-level atau market-closed sementara tidak membanjiri API setiap tick.
const protectionRetryCooldown = 60 * time.Second

// evaluateProtection menilai aturan Auto Break Even dan Auto Partial Close pada
// satu posisi yang masih terbuka di broker.
//
// Urutan evaluasi selalu Break Even lebih dulu daripada Partial Close apabila
// keduanya dipicu pada level R yang sama, sehingga sisa posisi sudah aman di
// entry ketika sebagian profit direalisasikan.
//
// Mengembalikan true bila masih ada proteksi yang belum tereksekusi pada posisi
// ini (dipakai monitor untuk memilih jeda polling adaptif).
func (s *Service) evaluateProtection(
	ctx context.Context,
	account *model.BrokerAccount,
	client broker.Client,
	pos *model.Position,
	live broker.PositionState,
) bool {
	slRules := account.EffectiveSLRules()
	partialRules := account.EffectivePartialRules()
	if snap, ok := model.ParseTradeManagementSnapshot(pos.TradeMgmtSnapshotJSON); ok {
		slRules = snap.SLRules
		partialRules = snap.PartialRules
	}

	slDone := pos.SLRuleStepDone
	if slDone == 0 && pos.BreakevenMovedAt != nil {
		slDone = 1
	}
	partialDone := pos.PartialRuleStepDone
	if partialDone == 0 && pos.PartialClosedAt != nil {
		partialDone = 1
	}

	needSL := slDone < len(slRules)
	needPartial := partialDone < len(partialRules)
	if !needSL && !needPartial {
		return false
	}

	pm, ok := client.(broker.PositionManager)
	if !ok {
		return false
	}

	initialSL := pos.InitialStopLoss
	if initialSL <= 0 {
		initialSL = pos.StopLoss
	}
	// Trigger R mengikuti struktur sinyal CISD (SignalEntryPrice) agar selaras
	// dengan level SL/TP ILA Platform; fallback ke OpenPrice untuk posisi lama.
	refEntry := pos.SignalEntryPrice
	if refEntry <= 0 {
		refEntry = pos.OpenPrice
	}
	refRisk := absDistance(refEntry, initialSL)
	if refRisk <= 0 {
		refEntry = pos.OpenPrice
		refRisk = absDistance(pos.OpenPrice, initialSL)
	}
	if refRisk <= 0 {
		return false
	}
	price := live.CurrentPrice
	if price <= 0 {
		p, err := client.CurrentPrice(ctx, pos.Symbol)
		if err != nil || p <= 0 {
			return true
		}
		price = p
	}
	currentR := runningR(pos.Direction, refEntry, price, refRisk)
	if currentR <= 0 {
		return true
	}

	now := s.opts.Clock()

	// Backfill snapshot SL & lot awal bagi posisi lama yang sudah terbuka
	// sebelum fitur ini aktif, sehingga OutcomeR & partial tetap akurat.
	if pos.InitialStopLoss <= 0 {
		pos.InitialStopLoss = initialSL
	}
	if pos.InitialLotSize <= 0 {
		if live.Lots > 0 {
			pos.InitialLotSize = live.Lots
		} else {
			pos.InitialLotSize = pos.LotSize
		}
	}

	// 1. Auto Move SL bertahap (selalu sebelum Partial Close jika trigger R sama).
	// Jika harga meloncat melewati beberapa tahap sekaligus, langsung terapkan tahap tertinggi.
	if needSL {
		targetIdx := -1
		for idx := slDone; idx < len(slRules); idx++ {
			if currentR >= slRules[idx].TriggerR {
				targetIdx = idx
			} else {
				break
			}
		}
		if targetIdx >= 0 {
			rule := slRules[targetIdx]
			var targetSL float64
			if rule.MoveSLToR <= 0 {
				// Break Even wajib mengunci harga fill aktual broker, bukan entry sinyal.
				targetSL = pos.OpenPrice
			} else {
				targetSL = slPriceAtR(pos.Direction, refEntry, refRisk, rule.MoveSLToR)
				if strings.EqualFold(pos.Direction, "BUY") && targetSL < pos.OpenPrice {
					targetSL = pos.OpenPrice
				} else if strings.EqualFold(pos.Direction, "SELL") && targetSL > pos.OpenPrice {
					targetSL = pos.OpenPrice
				}
			}
			// Jangan geser SL melewati harga pasar saat ini (bisa terjadi bila fill telat
			// sehingga harga menyentuh 1R struktur tapi belum di sisi profit fill broker).
			priceOnProfitSide := (strings.EqualFold(pos.Direction, "BUY") && price > targetSL) ||
				(strings.EqualFold(pos.Direction, "SELL") && price < targetSL)
			cooldownKey := fmt.Sprintf("%s:sl:%d", pos.ID, targetIdx)
			if targetIdx == 0 {
				cooldownKey = pos.ID + ":be"
			}
			if !priceOnProfitSide {
				// Tunggu hingga harga melewati targetSL di sisi profit.
			} else if slAlreadyAtOrBetterThan(pos.Direction, targetSL, live.StopLoss) {
				pos.StopLoss = live.StopLoss
				pos.SLRuleStepDone = targetIdx + 1
				if pos.BreakevenMovedAt == nil {
					pos.BreakevenMovedAt = &now
				}
				if err := s.store.UpdatePosition(ctx, pos); err != nil {
					s.logger.Warn("proteksi: gagal mencatat geser SL yang sudah aktif di broker",
						"position_id", pos.ID, "step", targetIdx+1, "error", err.Error())
				} else {
					slDone = pos.SLRuleStepDone
					needSL = slDone < len(slRules)
				}
			} else if !s.inProtectionCooldown(cooldownKey, now) {
				err := pm.ModifyPositionSLTP(ctx, broker.ModifySLTPRequest{
					Ticket:   pos.TicketNumber,
					Symbol:   pos.Symbol,
					StopLoss: &targetSL,
				})
				if err != nil {
					s.setProtectionCooldown(cooldownKey, now)
					s.logger.Warn("proteksi: gagal memindahkan SL",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"symbol", pos.Symbol, "step", targetIdx+1,
						"move_sl_to_r", rule.MoveSLToR, "current_r", roundTo(currentR, 2),
						"trigger_r", rule.TriggerR, "error", err.Error())
				} else {
					pos.StopLoss = targetSL
					pos.SLRuleStepDone = targetIdx + 1
					if pos.BreakevenMovedAt == nil {
						pos.BreakevenMovedAt = &now
					}
					if err := s.store.UpdatePosition(ctx, pos); err != nil {
						s.logger.Warn("proteksi: SL sudah digeser namun gagal simpan DB",
							"position_id", pos.ID, "step", targetIdx+1, "error", err.Error())
					} else {
						slDone = pos.SLRuleStepDone
						needSL = slDone < len(slRules)
					}
					s.logger.Info("proteksi: SL dipindahkan",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"symbol", pos.Symbol, "step", targetIdx+1,
						"sl", targetSL, "move_sl_to_r", rule.MoveSLToR,
						"current_r", roundTo(currentR, 2), "trigger_r", rule.TriggerR)
					if pp, ok := s.pub.(PositionProtectionPublisher); ok {
						pp.PublishPositionBreakeven(ctx, pos, rule.TriggerR)
					}
				}
			}
		}
	}

	// 2. Auto Partial Close bertahap (berbasis % dari lot awal).
	if needPartial {
		openLots := live.Lots
		if openLots <= 0 {
			openLots = pos.LotSize
		}
		baseLots := pos.InitialLotSize
		if baseLots <= 0 {
			baseLots = openLots
		}

		minLot := 0.01
		lotStep := 0.01
		specLoaded := false

		for idx := partialDone; idx < len(partialRules); idx++ {
			rule := partialRules[idx]
			if currentR < rule.TriggerR {
				break
			}
			cooldownKey := fmt.Sprintf("%s:partial:%d", pos.ID, idx)
			if idx == 0 {
				cooldownKey = pos.ID + ":partial"
			}
			if s.inProtectionCooldown(cooldownKey, now) {
				break
			}

			pct := rule.Percent
			if pct <= 0 {
				pct = model.DefaultPartialClosePercent
			}

			// UUIDv5 deterministik memastikan retry jaringan tidak menutup slice ganda.
			idempSeed := pos.ID + ":partial"
			if idx > 0 {
				idempSeed = fmt.Sprintf("%s:partial:%d", pos.ID, idx)
			}
			idempKey := uuid.NewSHA1(uuid.NameSpaceOID, []byte(idempSeed)).String()

			if pct >= 100 {
				_, err := pm.ClosePositionPartial(ctx, broker.PartialCloseRequest{
					Ticket:         pos.TicketNumber,
					Symbol:         pos.Symbol,
					Side:           pos.Direction,
					Lots:           0,
					IdempotencyKey: idempKey,
				})
				if err != nil {
					s.setProtectionCooldown(cooldownKey, now)
					s.logger.Warn("proteksi: gagal partial close 100%",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"symbol", pos.Symbol, "current_r", roundTo(currentR, 2),
						"error", err.Error())
					break
				}
				pos.PartialClosedAt = &now
				pos.PartialClosedLot = roundLotToStep(pos.PartialClosedLot+openLots, lotStep)
				pos.PartialClosePrice = price
				pos.LotSize = 0
				pos.PartialRuleStepDone = len(partialRules)
				if err := s.store.UpdatePosition(ctx, pos); err != nil {
					s.logger.Warn("proteksi: partial close 100% berhasil namun gagal simpan DB",
						"position_id", pos.ID, "error", err.Error())
				} else {
					partialDone = pos.PartialRuleStepDone
				}
				s.logger.Info("proteksi: partial close 100% (tutup penuh)",
					"position_id", pos.ID, "ticket", pos.TicketNumber,
					"symbol", pos.Symbol, "lots", openLots,
					"current_r", roundTo(currentR, 2), "trigger_r", rule.TriggerR)
				if pp, ok := s.pub.(PositionProtectionPublisher); ok {
					pp.PublishPositionPartialClose(ctx, pos, openLots, pct, rule.TriggerR, true)
				}
				break
			}

			if !specLoaded {
				if spec, err := client.Symbol(ctx, pos.Symbol); err == nil {
					if spec.MinLot > 0 {
						minLot = spec.MinLot
					}
					if spec.LotStep > 0 {
						lotStep = spec.LotStep
					}
				}
				specLoaded = true
			}

			closeLots := floorLotToStep(baseLots*float64(pct)/100.0, lotStep)
			if closeLots >= openLots-1e-9 {
				closeLots = floorLotToStep(openLots-minLot, lotStep)
			}
			remLots := openLots - closeLots
			if remLots > 1e-9 && remLots < minLot {
				// Sisakan minimal minLot agar broker tidak menolak sisa posisi.
				closeLots = floorLotToStep(openLots-minLot, lotStep)
			}

			if closeLots < minLot {
				// Lot terlalu kecil untuk dibagi: tandai step selesai agar tidak spam retry.
				pos.PartialRuleStepDone = idx + 1
				if pos.PartialClosedAt == nil {
					pos.PartialClosedAt = &now
				}
				_ = s.store.UpdatePosition(ctx, pos)
				partialDone = idx + 1
				s.logger.Warn("proteksi: partial close dilewati karena lot terlalu kecil",
					"position_id", pos.ID, "ticket", pos.TicketNumber, "step", idx+1,
					"open_lots", openLots, "base_lots", baseLots, "percent", pct, "min_lot", minLot)
				continue
			}

			res, err := pm.ClosePositionPartial(ctx, broker.PartialCloseRequest{
				Ticket:         pos.TicketNumber,
				Symbol:         pos.Symbol,
				Side:           pos.Direction,
				Lots:           closeLots,
				IdempotencyKey: idempKey,
			})
			if err != nil {
				s.setProtectionCooldown(cooldownKey, now)
				s.logger.Warn("proteksi: gagal partial close",
					"position_id", pos.ID, "ticket", pos.TicketNumber,
					"symbol", pos.Symbol, "step", idx+1, "lots", closeLots,
					"current_r", roundTo(currentR, 2), "error", err.Error())
				break
			}

			closed := res.ClosedLots
			if closed <= 0 {
				closed = closeLots
			}
			remaining := openLots - closed
			if remaining < 1e-9 {
				remaining = 0
			}
			openLots = roundLotToStep(remaining, lotStep)
			pos.PartialClosedAt = &now
			pos.PartialClosedLot = roundLotToStep(pos.PartialClosedLot+closed, lotStep)
			pos.PartialClosePrice = price
			pos.LotSize = openLots
			pos.PartialRuleStepDone = idx + 1
			if closedSlices, closedErr := client.ClosedSince(ctx, pos.OpenedAt.Unix()-60); closedErr == nil {
				var partialSum float64
				var matched bool
				var latestAt int64
				var latestPrice float64
				for _, slice := range closedSlices {
					if slice.Ticket != pos.TicketNumber {
						continue
					}
					partialSum = roundTo(partialSum+slice.Profit, 2)
					matched = true
					if slice.ClosedAt >= latestAt && slice.ExitPrice > 0 {
						latestAt = slice.ClosedAt
						latestPrice = slice.ExitPrice
					}
				}
				if matched {
					pos.PartialClosedProfit = &partialSum
					if latestPrice > 0 {
						pos.PartialClosePrice = latestPrice
					}
				}
			}
			if err := s.store.UpdatePosition(ctx, pos); err != nil {
				s.logger.Warn("proteksi: partial close berhasil namun gagal simpan DB",
					"position_id", pos.ID, "step", idx+1, "error", err.Error())
			} else {
				partialDone = pos.PartialRuleStepDone
			}
			s.logger.Info("proteksi: partial close berhasil",
				"position_id", pos.ID, "ticket", pos.TicketNumber,
				"symbol", pos.Symbol, "step", idx+1, "closed_lots", closed,
				"remaining_lots", pos.LotSize, "percent", pct,
				"current_r", roundTo(currentR, 2), "trigger_r", rule.TriggerR)
			if pp, ok := s.pub.(PositionProtectionPublisher); ok {
				pp.PublishPositionPartialClose(ctx, pos, closed, pct, rule.TriggerR, res.FullClosed || pos.LotSize <= 0)
			}
			if pos.LotSize <= 0 {
				break
			}
		}
		needPartial = partialDone < len(partialRules) && pos.LotSize > 0
	}

	return needSL || needPartial
}

func isSellDirection(side string) bool {
	return strings.EqualFold(side, "SELL") || strings.EqualFold(side, "SHORT")
}

func runningR(side string, openPrice, currentPrice, riskDist float64) float64 {
	if riskDist <= 0 {
		return 0
	}
	if isSellDirection(side) {
		return (openPrice - currentPrice) / riskDist
	}
	return (currentPrice - openPrice) / riskDist
}

func slPriceAtR(side string, openPrice, riskDist, targetR float64) float64 {
	if targetR <= 0 {
		return openPrice
	}
	if isSellDirection(side) {
		return math.Round((openPrice-riskDist*targetR)*100000) / 100000
	}
	return math.Round((openPrice+riskDist*targetR)*100000) / 100000
}

func slAlreadyAtOrBetterThan(side string, targetSL, currentSL float64) bool {
	if currentSL <= 0 {
		return false
	}
	const eps = 1e-9
	if isSellDirection(side) {
		return currentSL <= targetSL+eps
	}
	return currentSL >= targetSL-eps
}

func slAlreadyAtOrBetterThanEntry(side string, openPrice, currentSL float64) bool {
	return slAlreadyAtOrBetterThan(side, openPrice, currentSL)
}

func floorLotToStep(lots, step float64) float64 {
	if lots <= 0 {
		return 0
	}
	if step <= 0 {
		step = 0.01
	}
	steps := math.Floor(lots/step + 1e-9)
	out := steps * step
	digits := 2
	if step < 1 {
		digits = int(math.Ceil(-math.Log10(step)))
	}
	return roundTo(out, digits)
}

func (s *Service) inProtectionCooldown(key string, now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	until, ok := s.protectionCooldown[key]
	if !ok {
		return false
	}
	if now.After(until) {
		delete(s.protectionCooldown, key)
		return false
	}
	return true
}

func (s *Service) setProtectionCooldown(key string, now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.protectionCooldown == nil {
		s.protectionCooldown = make(map[string]time.Time)
	}
	if len(s.protectionCooldown) > 1024 {
		for k, until := range s.protectionCooldown {
			if now.After(until) {
				delete(s.protectionCooldown, k)
			}
		}
	}
	s.protectionCooldown[key] = now.Add(protectionRetryCooldown)
}
