package service

import (
	"context"
	"encoding/json"
	"strings"

	"ila/backend/internal/dto"
	"ila/backend/internal/model"
	"ila/backend/pkg/apperror"
)

type journalDetailReader interface {
	FindPositionByID(ctx context.Context, userID, positionID string) (*model.Position, error)
	FindSkippedBySignalID(ctx context.Context, userID, signalID string) (*model.UserSignal, error)
}

// JournalPositionDetail menyajikan detail 1 posisi milik user beserta sinyal
// asal (jika berasal dari sinyal) dan metadata setup terpisah sesuai strategi.
func (s *tradingService) JournalPositionDetail(ctx context.Context, userID, positionID string) (*dto.JournalPositionDetailResponse, error) {
	id := strings.TrimSpace(positionID)
	if id == "" {
		return nil, apperror.ErrBadRequest
	}
	reader, ok := s.journal.(journalDetailReader)
	if !ok {
		return nil, apperror.ErrNotFound
	}
	pos, err := reader.FindPositionByID(ctx, userID, id)
	if err != nil {
		return nil, err
	}

	var sig *model.Signal
	sources := map[string]model.Signal{}
	if strings.TrimSpace(pos.SourceSignalID) != "" && s.signalDetail != nil {
		if found, fErr := s.signalDetail.FindSignal(ctx, pos.SourceSignalID); fErr == nil && found != nil {
			sig = found
			sources[pos.SourceSignalID] = *found
		}
	}
	currencies := s.accountCurrencyMap(ctx, userID)
	mapped := jurnalPositionsResponse([]model.Position{*pos}, sources, currencies)
	out := &dto.JournalPositionDetailResponse{
		Position: mapped[0],
	}
	if sig != nil {
		out.Signal = buildSignalDetailDTO(sig, pos, nil)
		out.SetupILA2, out.SetupILA3 = s.resolveStructuredSetup(ctx, sig)
	}
	return out, nil
}

// JournalSkippedDetail menyajikan detail 1 sinyal tidak tereksekusi milik user
// beserta sinyal asal dan metadata setup terpisah sesuai strategi.
func (s *tradingService) JournalSkippedDetail(ctx context.Context, userID, signalID string) (*dto.JournalSkippedDetailResponse, error) {
	sid := strings.TrimSpace(signalID)
	if sid == "" {
		return nil, apperror.ErrBadRequest
	}
	reader, ok := s.journal.(journalDetailReader)
	if !ok {
		return nil, apperror.ErrNotFound
	}
	us, err := reader.FindSkippedBySignalID(ctx, userID, sid)
	if err != nil {
		return nil, err
	}

	skippedList := s.jurnalSkippedResponse(ctx, []model.UserSignal{*us})
	out := &dto.JournalSkippedDetailResponse{
		Skipped: skippedList[0],
	}

	var sig *model.Signal
	if s.signalDetail != nil {
		if found, fErr := s.signalDetail.FindSignal(ctx, us.SignalID); fErr == nil && found != nil {
			sig = found
		}
	}
	if sig == nil && strings.TrimSpace(us.EvalSnapshot) != "" {
		var snapshot model.Signal
		if json.Unmarshal([]byte(us.EvalSnapshot), &snapshot) == nil {
			sig = &snapshot
		}
	}
	if sig != nil {
		out.Signal = buildSignalDetailDTO(sig, nil, us)
		out.SetupILA2, out.SetupILA3 = s.resolveStructuredSetup(ctx, sig)
	}
	return out, nil
}

// SignalDetail menyajikan detail 1 riwayat sinyal untuk halaman /sinyal/:signalId
// dengan pagar akses identik daftar sinyal (tier, ILA 3.0, promo pair, retensi,
// dan kuota harian Free tier) serta metadata setup terpisah ILA 2.0 vs ILA 3.0.
func (s *tradingService) SignalDetail(ctx context.Context, userID, signalID string) (*dto.SignalDetailResponse, error) {
	sid := strings.TrimSpace(signalID)
	if sid == "" {
		return nil, apperror.ErrBadRequest
	}
	if s.signalDetail == nil || s.users == nil {
		return nil, apperror.ErrNotFound
	}
	user, err := s.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	sig, err := s.signalDetail.FindSignal(ctx, sid)
	if err != nil || sig == nil || isRadarSignalRow(sig) {
		return nil, apperror.ErrNotFound
	}

	var us *model.UserSignal
	if s.userSignal != nil {
		if found, usErr := s.userSignal.FindUserSignal(ctx, userID, sig.SignalID); usErr == nil {
			us = found
		}
	}

	var matchedPos *model.Position
	if s.positions != nil {
		if userPositions, posErr := s.positions.ListByUser(ctx, userID, DefaultPositionLimit*2); posErr == nil {
			for i := range userPositions {
				p := userPositions[i]
				if p.SourceSignalID == sig.SignalID || (us != nil && us.PositionID != "" && p.ID == us.PositionID) {
					matchedPos = &p
					break
				}
			}
		}
	}

	now := s.clock()
	tier := effectiveTier(user, now)
	if matchedPos == nil {
		if sig.StrategyVersion == "ila-3.0" && !s.canAccessILA3(ctx, user, now) {
			return nil, apperror.ErrForbidden
		}
		if s.promoPairs != nil && !promoPairBypassed(user.Role, tier) {
			if res, pErr := s.promoPairs.ActivePromoPairRestriction(ctx, userID, now); pErr == nil && res != nil && len(res.Rules) > 0 {
				if !res.Matches(sig.Symbol, sig.FeedSource) {
					return nil, apperror.ErrForbidden
				}
			}
		}
		if waktuTerjadi(sig).Before(now.Add(-signalRetention(tier))) {
			return nil, apperror.ErrNotFound
		}
	}

	delayed := false
	if FreeTierDelay > 0 && tier == "free" && matchedPos == nil && !model.IsWaitingSignalStatus(sig.Status) {
		visibleAt := sig.PublishedAt.Add(FreeTierDelay)
		if now.Before(visibleAt) || !now.Before(sig.ExpiresAt) {
			return nil, apperror.ErrNotFound
		}
		delayed = true
	}

	// Untuk pengguna Free yang tidak mengeksekusi sinyal ini, hormati kuota harian
	// per-cycle yang sama persis dengan daftar sinyal agar URL langsung tidak membocorkan angka.
	if tier == "free" && matchedPos == nil && s.signals != nil {
		includeRadar := false
		if list, lErr := s.SignalsFiltered(ctx, userID, SignalsQuery{
			Symbol:       sig.Symbol,
			FeedSource:   sig.FeedSource,
			Strategy:     sig.StrategyVersion,
			Htf:          sig.Htf,
			Ltf:          sig.Ltf,
			IncludeRadar: &includeRadar,
			Limit:        MaxSignalLimit,
		}); lErr == nil {
			for i := range list {
				if list[i].SignalID == sig.SignalID {
					if list[i].Locked {
						return &dto.SignalDetailResponse{Signal: list[i]}, nil
					}
					break
				}
			}
		}
	}

	resp := buildSignalDetailDTO(sig, matchedPos, us)
	resp.PublishedAt = waktuTerjadi(sig)
	resp.Delayed = delayed
	applySignalEvaluation(resp, sig, us)
	applySignalPosition(resp, matchedPos)
	if matchedPos != nil && resp.PositionCurrency == "" {
		if currencies := s.accountCurrencyMap(ctx, userID); currencies[matchedPos.BrokerAccountID] != "" {
			resp.PositionCurrency = currencies[matchedPos.BrokerAccountID]
		}
	}

	setup2, setup3 := s.resolveStructuredSetup(ctx, sig)
	out := &dto.SignalDetailResponse{
		Signal:    *resp,
		SetupILA2: setup2,
		SetupILA3: setup3,
	}
	if matchedPos != nil {
		out.PositionID = matchedPos.ID
	}
	return out, nil
}

func buildSignalDetailDTO(sig *model.Signal, pos *model.Position, us *model.UserSignal) *dto.SignalResponse {
	if sig == nil {
		return nil
	}
	resp := &dto.SignalResponse{
		SignalID:        sig.SignalID,
		Symbol:          sig.Symbol,
		StrategyVersion: sig.StrategyVersion,
		EngineVersion:   sig.EngineVersion,
		Htf:             sig.Htf,
		Ltf:             sig.Ltf,
		FeedSource:      sig.FeedSource,
		Direction:       sig.Direction,
		EntryPrice:      sig.EntryPrice,
		StopLoss:        sig.StopLoss,
		TakeProfit:      sig.TakeProfit,
		RiskReward:      sig.RiskReward,
		Status:          sig.Status,
		Summary:         sig.Summary,
		NextAction:      sig.NextAction,
		HtfSweep:        parseHtfSweep(sig.HtfSweepJSON),
		Cisd:            parseCISD(sig.CisdJSON),
		QuarterInfo:     sig.QuarterInfo,
		SSMTResult:      sig.SSMTResult,
		PublishedAt:     sig.PublishedAt,
		UpdatedAt:       sig.UpdatedAt,
		ExpiresAt:       sig.ExpiresAt,
		EvalStatus:      sig.SetupEvalStatus,
		EvalEntryAt:     sig.SetupEntryAt,
		EvalAt:          sig.SetupEvalAt,
		EvalPrice:       sig.SetupEvalPrice,
		EvalRLower:      sig.SetupEvalRLower,
		EvalNote:        sig.SetupEvalNote,
	}
	if pos != nil {
		resp.IsExecuted = true
		resp.PositionID = pos.ID
		resp.PositionStatus = pos.Status
		resp.OutcomeR = pos.OutcomeR
		resp.ProfitLoss = pos.ProfitLoss
		resp.PositionCurrency = pos.Currency
		resp.PnLKnown = pnlKnown(pos)
		resp.ClosedAt = pos.ClosedAt
	}
	if us != nil {
		resp.RejectReason = us.RejectReason
		if us.EvalStatus != "" {
			resp.EvalStatus = us.EvalStatus
			resp.EvalEntryAt = us.EvalEntryAt
			resp.EvalAt = us.EvalAt
			resp.EvalPrice = us.EvalPrice
			resp.EvalRLower = us.EvalRLower
			resp.EvalNote = us.EvalNote
			resp.EvalEvidence = us.EvalEvidence
		}
	}
	return resp
}

// resolveStructuredSetup mengambil data setup terstruktur dari tabel yang tepat
// (signal_setup_ila2 untuk ILA 2.0, signal_setup_ila3 untuk ILA 3.0) tanpa
// pernah mencampur keduanya, dengan fallback parsing langsung jika baris lama
// belum sempat di-backfill.
func (s *tradingService) resolveStructuredSetup(ctx context.Context, sig *model.Signal) (*dto.SignalSetupILA2Response, *dto.SignalSetupILA3Response) {
	if sig == nil {
		return nil, nil
	}
	strat := strings.ToLower(strings.TrimSpace(sig.StrategyVersion))
	if strat == "ila-3.0" {
		if s.signalSetups != nil {
			if row, err := s.signalSetups.FindILA3BySignalID(ctx, sig.SignalID); err == nil && row != nil {
				return nil, mapSetupILA3DTO(row)
			}
		}
		if parsed, ok := model.ParseILA3Setup(sig); ok {
			return nil, mapSetupILA3DTO(parsed)
		}
		return nil, nil
	}
	if s.signalSetups != nil {
		if row, err := s.signalSetups.FindILA2BySignalID(ctx, sig.SignalID); err == nil && row != nil {
			return mapSetupILA2DTO(row), nil
		}
	}
	if parsed, ok := model.ParseILA2Setup(sig); ok {
		return mapSetupILA2DTO(parsed), nil
	}
	return nil, nil
}

func mapSetupILA2DTO(r *model.SignalSetupILA2) *dto.SignalSetupILA2Response {
	if r == nil {
		return nil
	}
	return &dto.SignalSetupILA2Response{
		SignalID:           r.SignalID,
		Symbol:             r.Symbol,
		FeedSource:         r.FeedSource,
		EngineVersion:      r.EngineVersion,
		Htf:                r.Htf,
		Ltf:                r.Ltf,
		CycleName:          r.CycleName,
		Direction:          r.Direction,
		HtfKeyLevelType:    r.HtfKeyLevelType,
		HtfKeyLevelSubtype: r.HtfKeyLevelSubtype,
		HtfKeyLevelPrice:   r.HtfKeyLevelPrice,
		HtfFvgTop:          r.HtfFvgTop,
		HtfFvgBottom:       r.HtfFvgBottom,
		HtfC2Time:          r.HtfC2Time,
		HtfSwitchedToERL:   r.HtfSwitchedToERL,
		HtfDetails:         r.HtfDetails,
		CisdModel:          r.CisdModel,
		CisdDirection:      r.CisdDirection,
		CisdLevel:          r.CisdLevel,
		CisdExtremeSL:      r.CisdExtremeSL,
		LtfErlType:         r.LtfErlType,
		LtfErlPrice:        r.LtfErlPrice,
		LtfErlStatus:       r.LtfErlStatus,
		CisdBreakTime:      r.CisdBreakTime,
		CisdDetails:        r.CisdDetails,
		EntryPrice:         r.EntryPrice,
		StopLoss:           r.StopLoss,
		TakeProfit:         r.TakeProfit,
		RiskReward:         r.RiskReward,
		EntryAt:            r.EntryAt,
		OutcomeStatus:      r.OutcomeStatus,
		OutcomeR:           r.OutcomeR,
		OutcomePrice:       r.OutcomePrice,
		OutcomeAt:          r.OutcomeAt,
	}
}

func mapSetupILA3DTO(r *model.SignalSetupILA3) *dto.SignalSetupILA3Response {
	if r == nil {
		return nil
	}
	return &dto.SignalSetupILA3Response{
		SignalID:           r.SignalID,
		Symbol:             r.Symbol,
		FeedSource:         r.FeedSource,
		EngineVersion:      r.EngineVersion,
		Htf:                r.Htf,
		Ltf:                r.Ltf,
		CycleName:          r.CycleName,
		Direction:          r.Direction,
		SetupType:          r.SetupType,
		SequenceState:      r.SequenceState,
		HtfKeyLevelType:    r.HtfKeyLevelType,
		HtfKeyLevelSubtype: r.HtfKeyLevelSubtype,
		HtfKeyLevelPrice:   r.HtfKeyLevelPrice,
		HtfFvgTop:          r.HtfFvgTop,
		HtfFvgBottom:       r.HtfFvgBottom,
		QuarterInfo:        r.QuarterInfo,
		SSMTResult:         r.SSMTResult,
		SSMTConfirmed:      r.SSMTConfirmed,
		HtfDetails:         r.HtfDetails,
		CisdModel:          r.CisdModel,
		CisdDirection:      r.CisdDirection,
		CisdLevel:          r.CisdLevel,
		CisdExtremeSL:      r.CisdExtremeSL,
		CisdBreakTime:      r.CisdBreakTime,
		CisdDetails:        r.CisdDetails,
		EntryPrice:         r.EntryPrice,
		StopLoss:           r.StopLoss,
		TakeProfit:         r.TakeProfit,
		CriticalZoneTP:     r.CriticalZoneTP,
		FinalZoneTP:        r.FinalZoneTP,
		RiskReward:         r.RiskReward,
		EntryAt:            r.EntryAt,
		OutcomeStatus:      r.OutcomeStatus,
		OutcomeR:           r.OutcomeR,
		OutcomePrice:       r.OutcomePrice,
		OutcomeAt:          r.OutcomeAt,
	}
}
