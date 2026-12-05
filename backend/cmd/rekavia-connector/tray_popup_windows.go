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
	itemToggle
	itemUpdate
	itemDanger
)

type popupItem struct {
	id      uintptr
	label   string
	kind    popupItemKind
	checked bool
	rect    winRect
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
	p.fontCaps = mkFont(10, 600)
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

	p.width = p.sc(308)
	padX := p.sc(10)
	rowH := p.sc(34)

	// Header (52) + divider (1) + section label (24) + accounts
	y := p.sc(52) + p.sc(1) + p.sc(24)
	accCount := len(p.accounts)
	if accCount == 0 {
		y += p.sc(32)
	} else {
		if accCount > 5 {
			accCount = 5
		}
		y += int32(accCount) * p.sc(34)
	}
	y += p.sc(8) // padding bawah daftar akun
	y += p.sc(1) // divider
	y += p.sc(6) // padding atas menu

	p.items = p.items[:0]
	addItem := func(id uintptr, label string, kind popupItemKind, checked bool) {
		p.items = append(p.items, popupItem{
			id:      id,
			label:   label,
			kind:    kind,
			checked: checked,
			rect:    winRect{Left: padX, Top: y, Right: p.width - padX, Bottom: y + rowH},
		})
		y += rowH + p.sc(2)
	}

	// Baris update di paling atas bila pembaruan sudah siap
	if p.tc.cb.updateMenuLabel != nil {
		if lbl := p.tc.cb.updateMenuLabel(); strings.HasPrefix(lbl, "Restart untuk Update") {
			addItem(menuIDUpdate, lbl, itemUpdate, false)
			y += p.sc(4)
		}
	}

	addItem(menuIDOpen, "Buka ILA Platform", itemAction, false)
	if p.paused {
		addItem(menuIDPause, "Lanjutkan Eksekusi", itemAction, false)
	} else {
		addItem(menuIDPause, "Jeda Eksekusi", itemAction, false)
	}
	addItem(menuIDAutoStart, "Auto-Startup Windows", itemToggle, p.tc.cb.isAutoStart())
	addItem(menuIDStartMin, "Mulai di System Tray", itemToggle, p.tc.cb.isStartMin())
	addItem(menuIDShortcuts, "Buat Shortcut Desktop dan Start Menu", itemAction, false)

	if p.tc.cb.updateMenuLabel != nil {
		if lbl := p.tc.cb.updateMenuLabel(); lbl != "" && !strings.HasPrefix(lbl, "Restart untuk Update") {
			addItem(menuIDUpdate, lbl, itemAction, false)
		}
	}

	y += p.sc(6) // divider sebelum Keluar Total
	addItem(menuIDQuit, "Keluar Total", itemDanger, false)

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

	colBg := rgb(17, 17, 20)       // #111114
	colSurface := rgb(24, 24, 28)  // #18181C
	colHover := rgb(34, 34, 40)    // #222228
	colBorder := rgb(39, 39, 42)   // #27272A
	colText := rgb(244, 244, 245)  // #F4F4F5
	colMuted := rgb(161, 161, 170) // #A1A1AA
	colDim := rgb(113, 113, 122)   // #71717A
	colGreen := rgb(16, 185, 129)  // #10B981
	colGreenBg := rgb(12, 46, 36)  // emerald tint
	colGreenTx := rgb(110, 231, 183)
	colAmber := rgb(245, 158, 11) // #F59E0B
	colAmberBg := rgb(52, 34, 12)
	colAmberTx := rgb(252, 211, 77)
	colRose := rgb(244, 63, 94) // #F43F5E
	colRoseTx := rgb(251, 113, 133)
	colRoseHover := rgb(48, 20, 26)

	// Latar belakang utama
	fillRectColor(rc, colBg)

	// Header
	headerH := p.sc(52)
	fillRectColor(winRect{0, 0, w, headerH}, colSurface)
	drawText(p.fontBold, colText, "ILA Platform", winRect{p.sc(14), p.sc(9), w - p.sc(100), p.sc(28)}, dtLeft|dtSingleLine|dtVCenter)
	drawText(p.fontSmall, colDim, "Desktop Connector v"+desktopAppVersion, winRect{p.sc(14), p.sc(27), w - p.sc(100), p.sc(44)}, dtLeft|dtSingleLine|dtVCenter)

	// Status pill kanan header
	pillRect := winRect{w - p.sc(84), p.sc(14), w - p.sc(14), p.sc(38)}
	if p.paused {
		drawRoundBox(pillRect, p.sc(12), colAmberBg, 0)
		drawDot(pillRect.Left+p.sc(12), (pillRect.Top+pillRect.Bottom)/2, p.sc(3), colAmber)
		drawText(p.fontSmall, colAmberTx, "Dijeda", winRect{pillRect.Left + p.sc(20), pillRect.Top, pillRect.Right - p.sc(6), pillRect.Bottom}, dtLeft|dtSingleLine|dtVCenter)
	} else {
		drawRoundBox(pillRect, p.sc(12), colGreenBg, 0)
		drawDot(pillRect.Left+p.sc(12), (pillRect.Top+pillRect.Bottom)/2, p.sc(3), colGreen)
		drawText(p.fontSmall, colGreenTx, "Aktif", winRect{pillRect.Left + p.sc(20), pillRect.Top, pillRect.Right - p.sc(6), pillRect.Bottom}, dtLeft|dtSingleLine|dtVCenter)
	}

	// Divider bawah header
	y := headerH
	fillRectColor(winRect{0, y, w, y + 1}, colBorder)
	y++

	// Seksi Akun Broker
	drawText(p.fontCaps, colDim, "AKUN BROKER", winRect{p.sc(14), y + p.sc(6), w - p.sc(14), y + p.sc(22)}, dtLeft|dtSingleLine|dtVCenter)
	y += p.sc(24)

	if len(p.accounts) == 0 {
		drawText(p.fontSmall, colMuted, "Belum ada akun aktif di PC ini", winRect{p.sc(14), y, w - p.sc(14), y + p.sc(32)}, dtLeft|dtSingleLine|dtVCenter)
		y += p.sc(32)
	} else {
		shown := p.accounts
		if len(shown) > 5 {
			shown = shown[:5]
		}
		for _, acc := range shown {
			rowR := winRect{p.sc(10), y + p.sc(2), w - p.sc(10), y + p.sc(32)}
			drawRoundBox(rowR, p.sc(6), colSurface, 0)

			dotCol := colAmber
			statusText := "Menyambung..."
			statusCol := colAmberTx
			if acc.ServerConnected {
				dotCol = colGreen
				statusCol = colGreenTx
				if acc.LatencyMS > 0 {
					statusText = fmt.Sprintf("Online · %dms", acc.LatencyMS)
				} else {
					statusText = "Online"
				}
			} else if acc.LastError != "" {
				dotCol = colRose
				statusCol = colRoseTx
				statusText = "Terputus"
			}

			drawDot(rowR.Left+p.sc(12), (rowR.Top+rowR.Bottom)/2, p.sc(4), dotCol)
			label := acc.Label
			if label == "" {
				label = acc.BrokerType
			}
			brokerTag := acc.BrokerType
			switch strings.ToLower(brokerTag) {
			case "matchtrader":
				brokerTag = "Match-Trader"
			case "ctrader":
				brokerTag = "cTrader"
			case "mt5", "mt5_ea":
				brokerTag = "MT5 EA"
			}
			leftLabel := fmt.Sprintf("%s · %s", label, brokerTag)
			drawText(p.fontReg, colText, leftLabel, winRect{rowR.Left + p.sc(24), rowR.Top, rowR.Right - p.sc(92), rowR.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
			drawText(p.fontSmall, statusCol, statusText, winRect{rowR.Right - p.sc(90), rowR.Top, rowR.Right - p.sc(10), rowR.Bottom}, dtRight|dtSingleLine|dtVCenter)

			y += p.sc(34)
		}
	}

	y += p.sc(8)
	fillRectColor(winRect{0, y, w, y + 1}, colBorder)

	// Render item menu interaktif
	for i, it := range p.items {
		// Divider tipis sebelum Keluar Total
		if it.kind == itemDanger {
			divY := it.rect.Top - p.sc(4)
			fillRectColor(winRect{p.sc(12), divY, w - p.sc(12), divY + 1}, colBorder)
		}

		isHover := i == p.hoverIdx
		switch it.kind {
		case itemUpdate:
			bg := colGreenBg
			if isHover {
				bg = rgb(16, 68, 52)
			}
			drawRoundBox(it.rect, p.sc(7), bg, colGreen)
			drawText(p.fontBold, colGreenTx, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(10), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
		case itemDanger:
			if isHover {
				drawRoundBox(it.rect, p.sc(7), colRoseHover, 0)
			}
			drawText(p.fontReg, colRoseTx, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(10), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter)
		case itemToggle:
			if isHover {
				drawRoundBox(it.rect, p.sc(7), colHover, 0)
			}
			drawText(p.fontReg, colText, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(48), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
			// Mini pill switch di sisi kanan
			swW := p.sc(30)
			swH := p.sc(16)
			swR := winRect{
				Left:   it.rect.Right - p.sc(10) - swW,
				Top:    (it.rect.Top + it.rect.Bottom - swH) / 2,
				Right:  it.rect.Right - p.sc(10),
				Bottom: (it.rect.Top + it.rect.Bottom + swH) / 2,
			}
			trackCol := rgb(63, 63, 70)
			thumbX := swR.Left + p.sc(8)
			if it.checked {
				trackCol = colGreen
				thumbX = swR.Right - p.sc(8)
			}
			drawRoundBox(swR, swH, trackCol, 0)
			drawDot(thumbX, (swR.Top+swR.Bottom)/2, p.sc(5), rgb(255, 255, 255))
		default:
			if isHover {
				drawRoundBox(it.rect, p.sc(7), colHover, 0)
			}
			font := p.fontReg
			if it.id == menuIDOpen {
				font = p.fontBold
			}
			drawText(font, colText, it.label, winRect{it.rect.Left + p.sc(10), it.rect.Top, it.rect.Right - p.sc(10), it.rect.Bottom}, dtLeft|dtSingleLine|dtVCenter|dtEndEllipsis)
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
