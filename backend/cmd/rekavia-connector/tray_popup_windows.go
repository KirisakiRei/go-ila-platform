//go:build windows

package main

import (
	"fmt"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"ila/backend/internal/desktopconnector/engine"
)

var (
	modGdi32  = syscall.NewLazyDLL("gdi32.dll")
	modDwmapi = syscall.NewLazyDLL("dwmapi.dll")

	procRegisterClassExW = modUser32.NewProc("RegisterClassExW")
	procCreateWindowExW  = modUser32.NewProc("CreateWindowExW")
	procDefWindowProcW   = modUser32.NewProc("DefWindowProcW")
	procDestroyWindow    = modUser32.NewProc("DestroyWindow")
	procSetWindowPos     = modUser32.NewProc("SetWindowPos")
	procBeginPaint       = modUser32.NewProc("BeginPaint")
	procEndPaint         = modUser32.NewProc("EndPaint")
	procInvalidateRect   = modUser32.NewProc("InvalidateRect")
	procGetClientRect    = modUser32.NewProc("GetClientRect")
	procFillRect         = modUser32.NewProc("FillRect")
	procDrawTextW        = modUser32.NewProc("DrawTextW")
	procLoadCursorW      = modUser32.NewProc("LoadCursorW")
	procSetCursor        = modUser32.NewProc("SetCursor")
	procTrackMouseEvent  = modUser32.NewProc("TrackMouseEvent")
	procMonitorFromPoint = modUser32.NewProc("MonitorFromPoint")
	procGetMonitorInfoW  = modUser32.NewProc("GetMonitorInfoW")
	procGetDpiForWindow  = modUser32.NewProc("GetDpiForWindow")
	procReleaseCapture   = modUser32.NewProc("ReleaseCapture")
	procIsWindowVisible  = modUser32.NewProc("IsWindowVisible")

	procCreateCompatibleDC     = modGdi32.NewProc("CreateCompatibleDC")
	procCreateCompatibleBitmap = modGdi32.NewProc("CreateCompatibleBitmap")
	procSelectObject           = modGdi32.NewProc("SelectObject")
	procDeleteObject           = modGdi32.NewProc("DeleteObject")
	procDeleteDC               = modGdi32.NewProc("DeleteDC")
	procBitBlt                 = modGdi32.NewProc("BitBlt")
	procCreateSolidBrush       = modGdi32.NewProc("CreateSolidBrush")
	procCreatePen              = modGdi32.NewProc("CreatePen")
	procRoundRect              = modGdi32.NewProc("RoundRect")
	procEllipse                = modGdi32.NewProc("Ellipse")
	procCreateFontW            = modGdi32.NewProc("CreateFontW")
	procSetBkMode              = modGdi32.NewProc("SetBkMode")
	procSetTextColor           = modGdi32.NewProc("SetTextColor")

	procDwmSetWindowAttribute = modDwmapi.NewProc("DwmSetWindowAttribute")
)

const (
	wsPopup                 = 0x80000000
	wsExTopmost             = 0x00000008
	wsExToolWindow          = 0x00000080
	swpShowWindow           = 0x0040
	swpNoZOrder             = 0x0004
	hwndTopmost             = ^uintptr(0) // -1
	wmPaint                 = 0x000F
	wmEraseBkgnd            = 0x0014
	wmActivate              = 0x0006
	wmMouseMove             = 0x0200
	wmMouseLeave            = 0x02A3
	wmKeyDown               = 0x0100
	wmSetCursor             = 0x0020
	waInactive              = 0
	vkEscape                = 0x1B
	idcArrow                = 32512
	idcHand                 = 32649
	tmeLeave                = 0x00000002
	monitorDefaultToNearest = 2
	srcCopy                 = 0x00CC0020
	transparentBk           = 1
	cleartypeQuality        = 5
	dtLeft                  = 0x00000000
	dtRight                 = 0x00000002
	dtVCenter               = 0x00000004
	dtSingleLine            = 0x00000020
	dtEndEllipsis           = 0x00008000
	psSolid                 = 0
	psNull                  = 5
	dwmwaCornerPref         = 33
	dwmwaBorderColor        = 34
	dwmwcpRound             = 2
)

type winRect struct {
	Left, Top, Right, Bottom int32
}

type paintStruct struct {
	Hdc        uintptr
	FErase     int32
	RcPaint    winRect
	FRestore   int32
	FIncUpdate int32
	Rgb        [32]byte
}

type wndClassExW struct {
	CbSize        uint32
	Style         uint32
	LpfnWndProc   uintptr
	CbClsExtra    int32
	CbWndExtra    int32
	HInstance     uintptr
	HIcon         uintptr
	HCursor       uintptr
	HbrBackground uintptr
	LpszMenuName  *uint16
	LpszClassName *uint16
	HIconSm       uintptr
}

type trackMouseEventStruct struct {
	CbSize      uint32
	DwFlags     uint32
	HwndTrack   uintptr
	DwHoverTime uint32
}

type monitorInfo struct {
	CbSize    uint32
	RcMonitor winRect
	RcWork    winRect
	DwFlags   uint32
}

type popupItemKind int

const (
	itemAction popupItemKind = iota
	itemPrimary
	itemToggle
	itemUpdate
	itemDanger
)

type popupItem struct {
	id            uintptr
	label         string
	kind          popupItemKind
	checked       bool
	dividerBefore bool
	rect          winRect
}

type trayPopup struct {
	tc          *trayController
	hwnd        uintptr
	dpi         int32
	hoverIdx    int
	tracking    bool
	items       []popupItem
	accounts    []engine.WorkerStatus
	paused      bool
	width       int32
	height      int32
	fontBold    uintptr
	fontReg     uintptr
	fontSmall   uintptr
	fontCaps    uintptr
	cursorArrow uintptr
	cursorHand  uintptr
}

var (
	popupClassOnce sync.Once
	popupWndProcCB uintptr
	activePopup    *trayPopup
)

func rgb(r, g, b byte) uintptr {
	return uintptr(r) | uintptr(g)<<8 | uintptr(b)<<16
}

func (p *trayPopup) sc(px int32) int32 {
	if p.dpi <= 0 {
		return px
	}
	return (px*p.dpi + 48) / 96
}

func showCustomTrayPopup(tc *trayController) {
	if activePopup == nil {
		activePopup = createTrayPopup(tc)
	}
	if activePopup == nil || activePopup.hwnd == 0 {
		// Cadangan jika gagal membuat jendela kustom
		tc.showNativeContextMenu()
		return
	}
	activePopup.showAtCursor()
}

func destroyCustomTrayPopup() {
	if activePopup == nil {
		return
	}
	if activePopup.hwnd != 0 {
		procDestroyWindow.Call(activePopup.hwnd)
		activePopup.hwnd = 0
	}
	activePopup.freeFonts()
	activePopup = nil
}

func createTrayPopup(tc *trayController) *trayPopup {
	hInst, _, _ := procGetModuleHandleW.Call(0)
	className, _ := syscall.UTF16PtrFromString("ILAPlatformTrayPopup")
	arrow, _, _ := procLoadCursorW.Call(0, idcArrow)
	hand, _, _ := procLoadCursorW.Call(0, idcHand)

	popupClassOnce.Do(func() {
		popupWndProcCB = syscall.NewCallback(trayPopupWndProc)
		wc := wndClassExW{
			CbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
			LpfnWndProc:   popupWndProcCB,
			HInstance:     hInst,
			HCursor:       arrow,
			LpszClassName: className,
		}
		procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))
	})

	hwnd, _, _ := procCreateWindowExW.Call(
		wsExTopmost|wsExToolWindow,
		uintptr(unsafe.Pointer(className)),
		0,
		wsPopup,
		0, 0, 300, 300,
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		return nil
	}

	// Sudut membulat & warna bingkai halus bawaan Windows 11 (aman di Win10: noop)
	cornerPref := uint32(dwmwcpRound)
	procDwmSetWindowAttribute.Call(hwnd, dwmwaCornerPref, uintptr(unsafe.Pointer(&cornerPref)), 4)
	borderCol := uint32(rgb(39, 39, 42))
	procDwmSetWindowAttribute.Call(hwnd, dwmwaBorderColor, uintptr(unsafe.Pointer(&borderCol)), 4)

	p := &trayPopup{
		tc:          tc,
		hwnd:        hwnd,
		dpi:         96,
		hoverIdx:    -1,
		cursorArrow: arrow,
		cursorHand:  hand,
	}
	return p
}

func (p *trayPopup) initFonts() {
	p.freeFonts()
	face, _ := syscall.UTF16PtrFromString("Segoe UI")
	mkFont := func(px int32, weight int32) uintptr {
		h, _, _ := procCreateFontW.Call(
			uintptr(^uint32(p.sc(px)-1)), // -height
			0, 0, 0,
			uintptr(weight),
			0, 0, 0,
			0, 0, 0,
			cleartypeQuality,
			0,
			uintptr(unsafe.Pointer(face)),
		)
		return h
	}
	p.fontBold = mkFont(14, 600)
	p.fontReg = mkFont(13, 400)
	p.fontSmall = mkFont(11, 500)
	p.fontCaps = mkFont(11, 600)
}

func (p *trayPopup) freeFonts() {
	for _, f := range []*uintptr{&p.fontBold, &p.fontReg, &p.fontSmall, &p.fontCaps} {
		if *f != 0 {
			procDeleteObject.Call(*f)
			*f = 0
		}
	}
}

func (p *trayPopup) rebuildLayout() {
	if r, _, _ := procGetDpiForWindow.Call(p.hwnd); r >= 96 {
		p.dpi = int32(r)
	}
	p.initFonts()
	p.paused = p.tc.cb.isPaused()
	if p.tc.cb.listAccounts != nil {
		p.accounts = p.tc.cb.listAccounts()
	} else {
		p.accounts = nil
	}

	p.width = p.sc(312)
	padX := p.sc(10)
	rowH := p.sc(34)

	// Header (56) + divider (1) + section label (28) + accounts
	y := p.sc(56) + p.sc(1) + p.sc(28)
	accCount := len(p.accounts)
	if accCount == 0 {
		y += p.sc(30)
	} else {
		if accCount > 5 {
			accCount = 5
		}
		y += int32(accCount) * p.sc(30)
	}
	y += p.sc(10) // padding bawah daftar akun
	y += p.sc(1)  // divider
	y += p.sc(8)  // padding atas menu

	p.items = p.items[:0]
	addItem := func(id uintptr, label string, kind popupItemKind, checked bool, dividerBefore bool) {
		if dividerBefore {
			y += p.sc(9)
		}
		h := rowH
		if kind == itemPrimary || kind == itemUpdate {
			h = p.sc(36)
		}
		p.items = append(p.items, popupItem{
			id:            id,
			label:         label,
			kind:          kind,
			checked:       checked,
			dividerBefore: dividerBefore,
			rect:          winRect{Left: padX, Top: y, Right: p.width - padX, Bottom: y + h},
		})
		y += h + p.sc(2)
	}

	// Baris update di paling atas bila pembaruan sudah siap
	if p.tc.cb.updateMenuLabel != nil {
		if lbl := p.tc.cb.updateMenuLabel(); strings.HasPrefix(lbl, "Pasang Update") {
			addItem(menuIDUpdate, lbl, itemUpdate, false, false)
			y += p.sc(4)
		}
	}

	// Grup 1: Aksi utama
	addItem(menuIDOpen, "Buka ILA Platform", itemPrimary, false, false)
	if p.paused {
		addItem(menuIDPause, "Lanjutkan Eksekusi", itemAction, false, false)
	} else {
		addItem(menuIDPause, "Jeda Eksekusi", itemAction, false, false)
	}

	// Grup 2: Pengaturan startup & tray
	addItem(menuIDAutoStart, "Jalankan saat startup", itemToggle, p.tc.cb.isAutoStart(), true)
	addItem(menuIDStartMin, "Mulai di latar belakang", itemToggle, p.tc.cb.isStartMin(), false)

	// Grup 3: Utilitas
	addItem(menuIDShortcuts, "Buat Shortcut", itemAction, false, true)
	if p.tc.cb.updateMenuLabel != nil {
		if lbl := p.tc.cb.updateMenuLabel(); lbl != "" && !strings.HasPrefix(lbl, "Pasang Update") {
			addItem(menuIDUpdate, lbl, itemAction, false, false)
		}
	}

	// Grup 4: Tutup aplikasi
	addItem(menuIDQuit, "Tutup Aplikasi", itemDanger, false, true)

	p.height = y + p.sc(8)
}

func (p *trayPopup) showAtCursor() {
	p.rebuildLayout()
	p.hoverIdx = -1

	var pt point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))

	// Posisikan rapi di atas kursor tray, dikunci di dalam work area monitor.
	x := pt.X - p.width + p.sc(24)
	y := pt.Y - p.height - p.sc(10)

	packedPt := uintptr(uint32(pt.X)) | (uintptr(uint32(pt.Y)) << 32)
	hMon, _, _ := procMonitorFromPoint.Call(packedPt, monitorDefaultToNearest)
	if hMon != 0 {
		mi := monitorInfo{CbSize: uint32(unsafe.Sizeof(monitorInfo{}))}
		if ok, _, _ := procGetMonitorInfoW.Call(hMon, uintptr(unsafe.Pointer(&mi))); ok != 0 {
			margin := p.sc(8)
			if x+p.width > mi.RcWork.Right-margin {
				x = mi.RcWork.Right - p.width - margin
			}
			if x < mi.RcWork.Left+margin {
				x = mi.RcWork.Left + margin
			}
			if y+p.height > mi.RcWork.Bottom-margin {
				y = mi.RcWork.Bottom - p.height - margin
			}
			if y < mi.RcWork.Top+margin {
				y = mi.RcWork.Top + margin
			}
		}
	}

	procSetWindowPos.Call(
		p.hwnd,
		hwndTopmost,
		uintptr(x), uintptr(y),
		uintptr(p.width), uintptr(p.height),
		swpShowWindow,
	)
	procSetForegroundWindow.Call(p.hwnd)
	procInvalidateRect.Call(p.hwnd, 0, 0)
}

func (p *trayPopup) hide() {
	procShowWindow.Call(p.hwnd, swHide)
	p.hoverIdx = -1
}

func (p *trayPopup) hitTest(x, y int32) int {
	for i, it := range p.items {
		if x >= it.rect.Left && x <= it.rect.Right && y >= it.rect.Top && y <= it.rect.Bottom {
			return i
		}
	}
	return -1
}

func (p *trayPopup) handleClick(x, y int32) {
	idx := p.hitTest(x, y)
	if idx < 0 || idx >= len(p.items) {
		return
	}
	it := p.items[idx]
	switch it.id {
	case menuIDAutoStart:
		p.tc.cb.toggleAutoStart()
		p.rebuildLayout()
		procInvalidateRect.Call(p.hwnd, 0, 0)
	case menuIDStartMin:
		p.tc.cb.toggleStartMin()
		p.rebuildLayout()
		procInvalidateRect.Call(p.hwnd, 0, 0)
	case menuIDPause:
		p.tc.cb.togglePaused()
		if p.tc.cb.isPaused() {
			p.tc.updateTooltip("ILA Platform — Dijeda")
		} else {
			p.tc.updateTooltip("ILA Platform — Konektor Aktif")
		}
		p.rebuildLayout()
		procInvalidateRect.Call(p.hwnd, 0, 0)
	case menuIDOpen:
		p.hide()
		p.tc.showMainWindow()
	case menuIDShortcuts:
		p.hide()
		p.tc.cb.createShortcuts()
		p.tc.showBalloon("Shortcut Dibuat", "Shortcut ILA Platform sudah ditambahkan ke Desktop dan Start Menu.")
	case menuIDUpdate:
		p.hide()
		if p.tc.cb.onUpdateAction != nil {
			p.tc.cb.onUpdateAction()
		}
	case menuIDQuit:
		p.hide()
		p.tc.exiting.Store(true)
		p.tc.removeIcon()
		p.tc.cb.onQuit()
	}
}

func (p *trayPopup) paint() {
	var ps paintStruct
	hdc, _, _ := procBeginPaint.Call(p.hwnd, uintptr(unsafe.Pointer(&ps)))
	if hdc == 0 {
		return
	}
	defer procEndPaint.Call(p.hwnd, uintptr(unsafe.Pointer(&ps)))

	var rc winRect
	procGetClientRect.Call(p.hwnd, uintptr(unsafe.Pointer(&rc)))
	w := rc.Right - rc.Left
	h := rc.Bottom - rc.Top
	if w <= 0 || h <= 0 {
		return
	}

	memDC, _, _ := procCreateCompatibleDC.Call(hdc)
	bmp, _, _ := procCreateCompatibleBitmap.Call(hdc, uintptr(w), uintptr(h))
	oldBmp, _, _ := procSelectObject.Call(memDC, bmp)
	defer func() {
		procSelectObject.Call(memDC, oldBmp)
		procDeleteObject.Call(bmp)
		procDeleteDC.Call(memDC)
	}()

	procSetBkMode.Call(memDC, transparentBk)

	fillRectColor := func(r winRect, col uintptr) {
		br, _, _ := procCreateSolidBrush.Call(col)
		procFillRect.Call(memDC, uintptr(unsafe.Pointer(&r)), br)
		procDeleteObject.Call(br)
	}
	drawRoundBox := func(r winRect, radius int32, fillCol, borderCol uintptr) {
		br, _, _ := procCreateSolidBrush.Call(fillCol)
		var pen uintptr
		if borderCol == 0 {
			pen, _, _ = procCreatePen.Call(psNull, 0, 0)
		} else {
			pen, _, _ = procCreatePen.Call(psSolid, 1, borderCol)
		}
		ob, _, _ := procSelectObject.Call(memDC, br)
		op, _, _ := procSelectObject.Call(memDC, pen)
		procRoundRect.Call(memDC, uintptr(r.Left), uintptr(r.Top), uintptr(r.Right), uintptr(r.Bottom), uintptr(radius), uintptr(radius))
		procSelectObject.Call(memDC, ob)
		procSelectObject.Call(memDC, op)
		procDeleteObject.Call(br)
		procDeleteObject.Call(pen)
	}
	drawDot := func(cx, cy, radius int32, col uintptr) {
		br, _, _ := procCreateSolidBrush.Call(col)
		pen, _, _ := procCreatePen.Call(psNull, 0, 0)
		ob, _, _ := procSelectObject.Call(memDC, br)
		op, _, _ := procSelectObject.Call(memDC, pen)
		procEllipse.Call(memDC, uintptr(cx-radius), uintptr(cy-radius), uintptr(cx+radius+1), uintptr(cy+radius+1))
		procSelectObject.Call(memDC, ob)
		procSelectObject.Call(memDC, op)
		procDeleteObject.Call(br)
		procDeleteObject.Call(pen)
	}
	drawText := func(font uintptr, col uintptr, text string, r winRect, flags uintptr) {
		of, _, _ := procSelectObject.Call(memDC, font)
		procSetTextColor.Call(memDC, col)
		u16, _ := syscall.UTF16FromString(text)
		n := len(u16) - 1
		if n > 0 {
			procDrawTextW.Call(memDC, uintptr(unsafe.Pointer(&u16[0])), uintptr(n), uintptr(unsafe.Pointer(&r)), flags)
		}
		procSelectObject.Call(memDC, of)
	}

	// Palet selaras dengan tema gelap monokrom ILA Platform (globals.css .dark).
	// Warna semantik hanya dipakai untuk indikator status agar tampilan tetap tenang dan rapi.
	colBg := rgb(18, 18, 21)          // #121215
	colSurface := rgb(24, 24, 28)     // #18181C
	colPrimaryBg := rgb(30, 30, 36)   // #1E1E24
	colHover := rgb(38, 38, 45)       // #26262D
	colBorder := rgb(39, 39, 44)      // #27272C
	colDivider := rgb(35, 35, 40)     // #232328
	colText := rgb(244, 244, 245)     // #F4F4F5
	colTextSoft := rgb(228, 228, 231) // #E4E4E7
	colMuted := rgb(161, 161, 170)    // #A1A1AA
	colSubtle := rgb(138, 138, 148)   // #8A8A94 (kontras > 5:1 pada #121215)
	colGreen := rgb(34, 197, 94)      // #22C55E
	colGreenBg := rgb(20, 38, 29)     // subtle emerald tint
	colGreenBd := rgb(33, 66, 49)
	colGreenTx := rgb(167, 243, 208) // #A7F3D0
	colAmber := rgb(245, 158, 11)    // #F59E0B
	colAmberBg := rgb(44, 33, 16)
	colAmberBd := rgb(78, 56, 22)
	colAmberTx := rgb(252, 211, 77) // #FCD34D
	colRose := rgb(239, 68, 68)     // #EF4444
	colRoseTx := rgb(248, 113, 113) // #F87171
	colRoseHoverTx := rgb(252, 165, 165)
	colRoseHover := rgb(44, 22, 26)
	colSwitchOff := rgb(48, 48, 56)
	colThumbOff := rgb(158, 158, 168)
	colWhite := rgb(244, 244, 245)
	colWhiteHover := rgb(255, 255, 255)

	// Latar belakang utama
	fillRectColor(rc, colBg)

	// Header
	headerH := p.sc(56)
	fillRectColor(winRect{0, 0, w, headerH}, colSurface)
	drawText(p.fontBold, colText, "ILA Platform", winRect{p.sc(14), p.sc(10), w - p.sc(92), p.sc(29)}, dtLeft|dtSingleLine|dtVCenter)
	drawText(p.fontSmall, colSubtle, "Desktop · v"+desktopAppVersion, winRect{p.sc(14), p.sc(29), w - p.sc(92), p.sc(46)}, dtLeft|dtSingleLine|dtVCenter)

	// Status pill kanan header (proporsional dengan lebar teks)
	if p.paused {
		pillRect := winRect{w - p.sc(82), p.sc(16), w - p.sc(14), p.sc(40)}
		drawRoundBox(pillRect, p.sc(12), colAmberBg, colAmberBd)
		drawDot(pillRect.Left+p.sc(12), (pillRect.Top+pillRect.Bottom)/2, p.sc(3), colAmber)
		drawText(p.fontSmall, colAmberTx, "Dijeda", winRect{pillRect.Left + p.sc(20), pillRect.Top, pillRect.Right - p.sc(8), pillRect.Bottom}, dtLeft|dtSingleLine|dtVCenter)
	} else {
		pillRect := winRect{w - p.sc(74), p.sc(16), w - p.sc(14), p.sc(40)}
		drawRoundBox(pillRect, p.sc(12), colGreenBg, colGreenBd)
		drawDot(pillRect.Left+p.sc(12), (pillRect.Top+pillRect.Bottom)/2, p.sc(3), colGreen)
		drawText(p.fontSmall, colGreenTx, "Aktif", winRect{pillRect.Left + p.sc(20), pillRect.Top, pillRect.Right - p.sc(8), pillRect.Bottom}, dtLeft|dtSingleLine|dtVCenter)
	}

	// Divider bawah header
	y := headerH
	fillRectColor(winRect{0, y, w, y + 1}, colBorder)
	y++

	// Seksi Akun Terhubung (tanpa nested card agar lebih bersih)
	drawText(p.fontCaps, colSubtle, "Akun Terhubung", winRect{p.sc(14), y + p.sc(8), w - p.sc(14), y + p.sc(24)}, dtLeft|dtSingleLine|dtVCenter)
	y += p.sc(28)

	if len(p.accounts) == 0 {
		drawText(p.fontSmall, colMuted, "Belum ada akun aktif di PC ini", winRect{p.sc(14), y, w - p.sc(14), y + p.sc(30)}, dtLeft|dtSingleLine|dtVCenter)
		y += p.sc(30)
	} else {
		shown := p.accounts
		if len(shown) > 5 {
			shown = shown[:5]
		}
		for _, acc := range shown {
			rowR := winRect{p.sc(14), y, w - p.sc(14), y + p.sc(30)}

			brokerTag := acc.BrokerType
			switch strings.ToLower(brokerTag) {
			case "matchtrader":
				brokerTag = "Match-Trader"
			case "ctrader":
				brokerTag = "cTrader"
			case "mt5", "mt5_ea":
				brokerTag = "MT5 EA"
			case "mt4", "mt4_ea":
				brokerTag = "MT4 EA"
			}

			dotCol := colAmber
			metaText := "Menyambung..."
			metaCol := colAmberTx
			if acc.ServerConnected {
				dotCol = colGreen
				metaCol = colSubtle
				if acc.LatencyMS > 0 {
					metaText = fmt.Sprintf("%s · %dms", brokerTag, acc.LatencyMS)
				} else {
					metaText = brokerTag
				}
			} else if acc.LastError != "" {
				dotCol = colRose
				metaCol = colRoseTx
				metaText = "Terputus"
			}

			drawDot(rowR.Left+p.sc(4), (rowR.Top+rowR.Bottom)/2, p.sc(3), dotCol)
			label := acc.Label
			if label == "" {
				label = brokerTag
			}
			drawText(p.fontReg, colText, label, winRect{rowR.Left + p.sc(14), rowR.Top, rowR.Right - p.sc(132), rowR.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
			drawText(p.fontSmall, metaCol, metaText, winRect{rowR.Right - p.sc(130), rowR.Top, rowR.Right, rowR.Bottom}, dtRight|dtSingleLine|dtVCenter|dtEndEllipsis)

			y += p.sc(30)
		}
	}

	y += p.sc(10)
	fillRectColor(winRect{0, y, w, y + 1}, colBorder)

	// Render item menu interaktif
	for i, it := range p.items {
		if it.dividerBefore {
			divY := it.rect.Top - p.sc(5)
			fillRectColor(winRect{p.sc(14), divY, w - p.sc(14), divY + 1}, colDivider)
		}

		isHover := i == p.hoverIdx
		switch it.kind {
		case itemUpdate:
			bg := colWhite
			if isHover {
				bg = colWhiteHover
			}
			drawRoundBox(it.rect, p.sc(8), bg, 0)
			drawText(p.fontBold, colBg, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(10), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
		case itemPrimary:
			bg := colPrimaryBg
			if isHover {
				bg = colHover
			}
			drawRoundBox(it.rect, p.sc(8), bg, colBorder)
			drawText(p.fontBold, colText, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(10), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
		case itemDanger:
			txCol := colRoseTx
			if isHover {
				drawRoundBox(it.rect, p.sc(7), colRoseHover, 0)
				txCol = colRoseHoverTx
			}
			drawText(p.fontReg, txCol, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(10), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter)
		case itemToggle:
			if isHover {
				drawRoundBox(it.rect, p.sc(7), colHover, 0)
			}
			drawText(p.fontReg, colTextSoft, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(52), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
			// Switch monokrom selaras dengan Switch.tsx (putih + titik gelap saat aktif)
			swW := p.sc(32)
			swH := p.sc(18)
			swR := winRect{
				Left:   it.rect.Right - p.sc(10) - swW,
				Top:    (it.rect.Top + it.rect.Bottom - swH) / 2,
				Right:  it.rect.Right - p.sc(10),
				Bottom: (it.rect.Top + it.rect.Bottom + swH) / 2,
			}
			trackCol := colSwitchOff
			thumbCol := colThumbOff
			thumbX := swR.Left + p.sc(9)
			if it.checked {
				trackCol = colWhite
				thumbCol = colBg
				thumbX = swR.Right - p.sc(9)
			}
			drawRoundBox(swR, swH, trackCol, 0)
			drawDot(thumbX, (swR.Top+swR.Bottom)/2, p.sc(5), thumbCol)
		default:
			if isHover {
				drawRoundBox(it.rect, p.sc(7), colHover, 0)
			}
			txCol := colTextSoft
			if it.id == menuIDPause && p.paused {
				txCol = colAmberTx
			}
			drawText(p.fontReg, txCol, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(10), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
		}
	}

	// Bingkai 1px halus (berguna juga di Windows 10)
	borderBr, _, _ := procCreateSolidBrush.Call(colBorder)
	procFillRect.Call(memDC, uintptr(unsafe.Pointer(&winRect{0, 0, w, 1})), borderBr)
	procFillRect.Call(memDC, uintptr(unsafe.Pointer(&winRect{0, h - 1, w, h})), borderBr)
	procFillRect.Call(memDC, uintptr(unsafe.Pointer(&winRect{0, 0, 1, h})), borderBr)
	procFillRect.Call(memDC, uintptr(unsafe.Pointer(&winRect{w - 1, 0, w, h})), borderBr)
	procDeleteObject.Call(borderBr)

	procBitBlt.Call(hdc, 0, 0, uintptr(w), uintptr(h), memDC, 0, 0, srcCopy)
}

func trayPopupWndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	p := activePopup
	if p == nil || p.hwnd != hwnd {
		r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
		return r
	}

	switch msg {
	case wmEraseBkgnd:
		return 1
	case wmPaint:
		p.paint()
		return 0
	case wmActivate:
		if uint16(wParam&0xffff) == waInactive {
			p.hide()
		}
		return 0
	case wmKeyDown:
		if wParam == vkEscape {
			p.hide()
		}
		return 0
	case wmMouseMove:
		if !p.tracking {
			tme := trackMouseEventStruct{
				CbSize:    uint32(unsafe.Sizeof(trackMouseEventStruct{})),
				DwFlags:   tmeLeave,
				HwndTrack: hwnd,
			}
			procTrackMouseEvent.Call(uintptr(unsafe.Pointer(&tme)))
			p.tracking = true
		}
		x := int32(int16(lParam & 0xffff))
		y := int32(int16((lParam >> 16) & 0xffff))
		idx := p.hitTest(x, y)
		if idx != p.hoverIdx {
			p.hoverIdx = idx
			procInvalidateRect.Call(hwnd, 0, 0)
		}
		return 0
	case wmMouseLeave:
		p.tracking = false
		if p.hoverIdx != -1 {
			p.hoverIdx = -1
			procInvalidateRect.Call(hwnd, 0, 0)
		}
		return 0
	case wmSetCursor:
		if p.hoverIdx >= 0 {
			procSetCursor.Call(p.cursorHand)
		} else {
			procSetCursor.Call(p.cursorArrow)
		}
		return 1
	case wmLButtonUp:
		x := int32(int16(lParam & 0xffff))
		y := int32(int16((lParam >> 16) & 0xffff))
		p.handleClick(x, y)
		return 0
	}

	r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
	return r
}
