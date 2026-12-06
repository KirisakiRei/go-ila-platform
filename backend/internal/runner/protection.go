package runner

import (
	"context"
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
	needBE := account.BreakevenEnabled && pos.BreakevenMovedAt == nil
	needPartial := account.PartialCloseEnabled && pos.PartialClosedAt == nil
	if !needBE && !needPartial {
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
	riskDist := absDistance(pos.OpenPrice, initialSL)
	if riskDist <= 0 {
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

	currentR := runningR(pos.Direction, pos.OpenPrice, price, riskDist)
	if currentR <= 0 {
		return true
	}

	now := s.opts.Clock()

	// Backfill snapshot SL & lot awal bagi posisi lama yang sudah terbuka
	// sebelum fitur ini aktif, sehingga OutcomeR tetap benar setelah BE/Partial.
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

	// 1. Auto Break Even: pindahkan SL tepat ke OpenPrice (0 offset).
	if needBE {
		triggerR := account.BreakevenTriggerR
		if triggerR <= 0 {
			triggerR = model.DefaultBreakevenTriggerR
		}
		if currentR >= triggerR {
			if slAlreadyAtOrBetterThanEntry(pos.Direction, pos.OpenPrice, live.StopLoss) {
				pos.StopLoss = live.StopLoss
				pos.BreakevenMovedAt = &now
				if err := s.store.UpdatePosition(ctx, pos); err != nil {
					s.logger.Warn("proteksi: gagal mencatat break even yang sudah aktif di broker",
						"position_id", pos.ID, "error", err.Error())
				} else {
					needBE = false
				}
			} else if !s.inProtectionCooldown(pos.ID+":be", now) {
				bePrice := pos.OpenPrice
				err := pm.ModifyPositionSLTP(ctx, broker.ModifySLTPRequest{
					Ticket:   pos.TicketNumber,
					Symbol:   pos.Symbol,
					StopLoss: &bePrice,
				})
				if err != nil {
					s.setProtectionCooldown(pos.ID+":be", now)
					s.logger.Warn("proteksi: gagal memindahkan SL ke break even",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"symbol", pos.Symbol, "current_r", roundTo(currentR, 2),
						"trigger_r", triggerR, "error", err.Error())
				} else {
					pos.StopLoss = bePrice
					pos.BreakevenMovedAt = &now
					if err := s.store.UpdatePosition(ctx, pos); err != nil {
						s.logger.Warn("proteksi: SL sudah di BE namun gagal simpan DB",
							"position_id", pos.ID, "error", err.Error())
					} else {
						needBE = false
					}
					s.logger.Info("proteksi: break even diterapkan",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"symbol", pos.Symbol, "sl", bePrice,
						"current_r", roundTo(currentR, 2), "trigger_r", triggerR)
					if pp, ok := s.pub.(PositionProtectionPublisher); ok {
						pp.PublishPositionBreakeven(ctx, pos, triggerR)
					}
				}
			}
		}
	}

	// 2. Auto Partial Close: realisasikan 1%–100% volume saat mencapai trigger R.
	if needPartial {
		triggerR := account.PartialCloseTriggerR
		if triggerR <= 0 {
			triggerR = model.DefaultPartialCloseTriggerR
		}
		if currentR >= triggerR && !s.inProtectionCooldown(pos.ID+":partial", now) {
			pct := account.PartialClosePercent
			if pct <= 0 {
				pct = model.DefaultPartialClosePercent
			}
			openLots := live.Lots
			if openLots <= 0 {
				openLots = pos.LotSize
			}

			// UUIDv5 deterministik memastikan retry jaringan tidak menutup slice ganda.
			idempKey := uuid.NewSHA1(uuid.NameSpaceOID, []byte(pos.ID+":partial")).String()

			if pct >= 100 {
				_, err := pm.ClosePositionPartial(ctx, broker.PartialCloseRequest{
					Ticket:         pos.TicketNumber,
					Symbol:         pos.Symbol,
					Side:           pos.Direction,
					Lots:           0,
					IdempotencyKey: idempKey,
				})
				if err != nil {
					s.setProtectionCooldown(pos.ID+":partial", now)
					s.logger.Warn("proteksi: gagal partial close 100%",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"symbol", pos.Symbol, "current_r", roundTo(currentR, 2),
						"error", err.Error())
				} else {
					pos.PartialClosedAt = &now
					pos.PartialClosedLot = openLots
					pos.PartialClosePrice = price
					if err := s.store.UpdatePosition(ctx, pos); err != nil {
						s.logger.Warn("proteksi: partial close 100% berhasil namun gagal simpan DB",
							"position_id", pos.ID, "error", err.Error())
					} else {
						needPartial = false
					}
					s.logger.Info("proteksi: partial close 100% (tutup penuh)",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"symbol", pos.Symbol, "lots", openLots,
						"current_r", roundTo(currentR, 2), "trigger_r", triggerR)
					if pp, ok := s.pub.(PositionProtectionPublisher); ok {
						pp.PublishPositionPartialClose(ctx, pos, openLots, pct, triggerR, true)
					}
				}
			} else {
				minLot := 0.01
				lotStep := 0.01
				if spec, err := client.Symbol(ctx, pos.Symbol); err == nil {
					if spec.MinLot > 0 {
						minLot = spec.MinLot
					}
					if spec.LotStep > 0 {
						lotStep = spec.LotStep
					}
				}

				closeLots := floorLotToStep(openLots*float64(pct)/100.0, lotStep)
				remLots := openLots - closeLots
				if remLots > 1e-9 && remLots < minLot {
					// Sisakan minimal minLot agar broker tidak menolak sisa posisi.
					closeLots = floorLotToStep(openLots-minLot, lotStep)
				}

				if closeLots < minLot {
					// Lot terlalu kecil untuk dibagi: tandai selesai agar tidak
					// mengulang peringatan di setiap tick.
					pos.PartialClosedAt = &now
					pos.PartialClosedLot = 0
					_ = s.store.UpdatePosition(ctx, pos)
					needPartial = false
					s.logger.Warn("proteksi: partial close dilewati karena lot terlalu kecil",
						"position_id", pos.ID, "ticket", pos.TicketNumber,
						"open_lots", openLots, "percent", pct, "min_lot", minLot)
				} else {
					res, err := pm.ClosePositionPartial(ctx, broker.PartialCloseRequest{
						Ticket:         pos.TicketNumber,
						Symbol:         pos.Symbol,
						Side:           pos.Direction,
						Lots:           closeLots,
						IdempotencyKey: idempKey,
					})
					if err != nil {
						s.setProtectionCooldown(pos.ID+":partial", now)
						s.logger.Warn("proteksi: gagal partial close",
							"position_id", pos.ID, "ticket", pos.TicketNumber,
							"symbol", pos.Symbol, "lots", closeLots,
							"current_r", roundTo(currentR, 2), "error", err.Error())
					} else {
						closed := res.ClosedLots
						if closed <= 0 {
							closed = closeLots
						}
						remaining := openLots - closed
						if remaining < 1e-9 {
							remaining = 0
						}
						pos.PartialClosedAt = &now
						pos.PartialClosedLot = closed
						pos.PartialClosePrice = price
						pos.LotSize = roundLotToStep(remaining, lotStep)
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
								"position_id", pos.ID, "error", err.Error())
						} else {
							needPartial = false
						}
						s.logger.Info("proteksi: partial close berhasil",
							"position_id", pos.ID, "ticket", pos.TicketNumber,
							"symbol", pos.Symbol, "closed_lots", closed,
							"remaining_lots", pos.LotSize, "percent", pct,
							"current_r", roundTo(currentR, 2), "trigger_r", triggerR)
						if pp, ok := s.pub.(PositionProtectionPublisher); ok {
							pp.PublishPositionPartialClose(ctx, pos, closed, pct, triggerR, res.FullClosed || pos.LotSize <= 0)
						}
					}
				}
			}
		}
	}

	return needBE || needPartial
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

func slAlreadyAtOrBetterThanEntry(side string, openPrice, currentSL float64) bool {
	if currentSL <= 0 {
		return false
	}
	const eps = 1e-9
	if isSellDirection(side) {
		return currentSL <= openPrice+eps
	}
	return currentSL >= openPrice-eps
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
