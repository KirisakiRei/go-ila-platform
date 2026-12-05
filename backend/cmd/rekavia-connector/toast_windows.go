//go:build windows

package main

import (
	"runtime"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"ila/backend/internal/desktopconnector/engine"
)

var (
	procToastGetMessageW          = modUser32.NewProc("GetMessageW")
	procToastTranslateMessage     = modUser32.NewProc("TranslateMessage")
	procToastDispatchMessageW     = modUser32.NewProc("DispatchMessageW")
	procToastPostQuitMessage      = modUser32.NewProc("PostQuitMessage")
	procToastSetTimer             = modUser32.NewProc("SetTimer")
	procToastKillTimer            = modUser32.NewProc("KillTimer")
	procToastMessageBeep          = modUser32.NewProc("MessageBeep")
	procToastSystemParametersInfo = modUser32.NewProc("SystemParametersInfoW")
	procToastShowWindow           = modUser32.NewProc("ShowWindow")
)

const (
	wsExNoActivate     = 0x08000000
	swShowNoActivate   = 4
	swpNoActivate      = 0x0010
	swpNoSize          = 0x0001
	wmTimer            = 0x0113
	wmLButtonUpToast   = 0x0202
	wmAppToastShow     = 0x8000 + 41
	wmAppToastCloseAll = 0x8000 + 42
	spiGetWorkArea     = 0x0030
	dtWordBreak        = 0x00000010
	dtNoPrefix         = 0x00000800
	mbIconAsterisk     = 0x00000040
	toastMaxVisible    = 3
	toastAutoCloseMS   = 5500
	toastTimerID       = 901
	hwndMessageOnly    = ^uintptr(2) // HWND_MESSAGE (-3)
)

type winMsg struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      point
}

type toastWindow struct {
	hwnd       uintptr
	ev         engine.AlertEvent
	dpi        int32
	w, h       int32
	hoverClose bool
	hoverCard  bool
	closeRect  winRect
	tracking   bool
}

// desktopToastManager mengelola notifikasi toast gelap mengambang di pojok kanan bawah
// Windows (gaya Telegram Desktop) pada UI thread terpisah agar aman dipanggil dari
// goroutine manapun tanpa mengganggu WebView2 maupun mencuri fokus jendela aktif.
type desktopToastManager struct {
	onClick         func(url string)
	shouldPlaySound func() bool

	mu        sync.Mutex
	hostHWND  uintptr
	pending   []engine.AlertEvent
	visible   []*toastWindow
	byHWND    map[uintptr]*toastWindow
	started   bool
	stopped   bool
	readyCh   chan struct{}
	fontBrand uintptr
	fontTitle uintptr
	fontBody  uintptr
	fontClose uintptr
}

var (
	activeToastMgr  *desktopToastManager
	toastClassOnce  sync.Once
	toastClassReady bool
	toastClassName  = syscall.StringToUTF16Ptr("ILADesktopToastClass")
	toastHostClass  = syscall.StringToUTF16Ptr("ILADesktopToastHostClass")
)

func newDesktopToastManager(onClick func(url string), shouldPlaySound func() bool) *desktopToastManager {
	tm := &desktopToastManager{
		onClick:         onClick,
		shouldPlaySound: shouldPlaySound,
		byHWND:          make(map[uintptr]*toastWindow),
		readyCh:         make(chan struct{}),
	}
	activeToastMgr = tm
	go tm.uiLoop()
	<-tm.readyCh
	return tm
}

func (tm *desktopToastManager) Show(ev engine.AlertEvent) {
	if tm == nil {
		return
	}
	tm.mu.Lock()
	if tm.stopped || tm.hostHWND == 0 {
		tm.mu.Unlock()
		return
	}
	if len(tm.pending) >= 12 {
		tm.pending = tm.pending[1:]
	}
	tm.pending = append(tm.pending, ev)
	host := tm.hostHWND
	tm.mu.Unlock()

	procPostMessageWMT5.Call(host, wmAppToastShow, 0, 0)
}

func (tm *desktopToastManager) Stop() {
	if tm == nil {
		return
	}
	tm.mu.Lock()
	if tm.stopped {
		tm.mu.Unlock()
		return
	}
	tm.stopped = true
	host := tm.hostHWND
	tm.mu.Unlock()

	if host != 0 {
		procPostMessageWMT5.Call(host, wmAppToastCloseAll, 0, 0)
	}
}

func (tm *desktopToastManager) uiLoop() {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	hInst, _, _ := procGetModuleHandleW.Call(0)
	toastClassOnce.Do(func() {
		cursorArrow, _, _ := procLoadCursorW.Call(0, idcArrow)

		var hostCls wndClassExW
		hostCls.CbSize = uint32(unsafe.Sizeof(hostCls))
		hostCls.LpfnWndProc = syscall.NewCallback(toastHostWndProc)
		hostCls.HInstance = hInst
		hostCls.LpszClassName = toastHostClass
		procRegisterClassExW.Call(uintptr(unsafe.Pointer(&hostCls)))

		var cls wndClassExW
		cls.CbSize = uint32(unsafe.Sizeof(cls))
		cls.LpfnWndProc = syscall.NewCallback(toastCardWndProc)
		cls.HInstance = hInst
		cls.HCursor = cursorArrow
		cls.LpszClassName = toastClassName
		atom, _, _ := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&cls)))
		toastClassReady = atom != 0
	})

	if toastClassReady {
		host, _, _ := procCreateWindowExW.Call(
			0,
			uintptr(unsafe.Pointer(toastHostClass)),
			0,
			0,
			0, 0, 0, 0,
			hwndMessageOnly,
			0,
			hInst,
			0,
		)
		tm.mu.Lock()
		tm.hostHWND = host
		tm.started = host != 0
		tm.mu.Unlock()
	}
	close(tm.readyCh)

	if tm.hostHWND == 0 {
		return
	}

	var msg winMsg
	for {
		ret, _, _ := procToastGetMessageW.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(ret) <= 0 {
			break
		}
		procToastTranslateMessage.Call(uintptr(unsafe.Pointer(&msg)))
		procToastDispatchMessageW.Call(uintptr(unsafe.Pointer(&msg)))
	}
	tm.freeFonts()
}

func (tm *desktopToastManager) ensureFonts(dpi int32) {
	if tm.fontTitle != 0 {
		return
	}
	sc := func(px int32) int32 {
		v := (px * dpi) / 96
		if v < 1 {
			return 1
		}
		return v
	}
	makeFont := func(px int32, weight int32) uintptr {
		face := syscall.StringToUTF16Ptr("Segoe UI")
		h, _, _ := procCreateFontW.Call(
			uintptr(uint32(-sc(px))),
			0, 0, 0,
			uintptr(weight),
			0, 0, 0,
			1, 0, 0,
			cleartypeQuality,
			0,
			uintptr(unsafe.Pointer(face)),
		)
		return h
	}
	tm.fontBrand = makeFont(10, 600)
	tm.fontTitle = makeFont(13, 600)
	tm.fontBody = makeFont(12, 400)
	tm.fontClose = makeFont(14, 400)
}

func (tm *desktopToastManager) freeFonts() {
	for _, f := range []uintptr{tm.fontBrand, tm.fontTitle, tm.fontBody, tm.fontClose} {
		if f != 0 {
			procDeleteObject.Call(f)
		}
	}
	tm.fontBrand, tm.fontTitle, tm.fontBody, tm.fontClose = 0, 0, 0, 0
}

func (tm *desktopToastManager) drainPendingOnUIThread() {
	tm.mu.Lock()
	if tm.stopped {
		tm.pending = nil
		tm.mu.Unlock()
		return
	}
	var batch []engine.AlertEvent
	for len(tm.pending) > 0 && len(tm.visible) < toastMaxVisible {
		batch = append(batch, tm.pending[0])
		tm.pending = tm.pending[1:]
	}
	tm.mu.Unlock()

	for _, ev := range batch {
		tm.createToastCardOnUIThread(ev)
	}
	if len(batch) > 0 {
		tm.relayoutOnUIThread()
		if tm.shouldPlaySound == nil || tm.shouldPlaySound() {
			procToastMessageBeep.Call(mbIconAsterisk)
		}
	}
}

func (tm *desktopToastManager) createToastCardOnUIThread(ev engine.AlertEvent) {
	hInst, _, _ := procGetModuleHandleW.Call(0)
	hwnd, _, _ := procCreateWindowExW.Call(
		wsExTopmost|wsExToolWindow|wsExNoActivate,
		uintptr(unsafe.Pointer(toastClassName)),
		0,
		wsPopup,
		0, 0, 340, 88,
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		return
	}

	dpi := int32(96)
	if procGetDpiForWindow.Find() == nil {
		if d, _, _ := procGetDpiForWindow.Call(hwnd); d >= 96 && d <= 384 {
			dpi = int32(d)
		}
	}
	tm.ensureFonts(dpi)

	sc := func(px int32) int32 { return (px * dpi) / 96 }
	w := sc(348)
	h := sc(90)

	if procDwmSetWindowAttribute.Find() == nil {
		pref := uint32(dwmwcpRound)
		procDwmSetWindowAttribute.Call(hwnd, dwmwaCornerPref, uintptr(unsafe.Pointer(&pref)), unsafe.Sizeof(pref))
		border := uint32(rgb(0x27, 0x27, 0x2a))
		procDwmSetWindowAttribute.Call(hwnd, dwmwaBorderColor, uintptr(unsafe.Pointer(&border)), unsafe.Sizeof(border))
	}

	tw := &toastWindow{
		hwnd: hwnd,
		ev:   ev,
		dpi:  dpi,
		w:    w,
		h:    h,
		closeRect: winRect{
			Left:   w - sc(28),
			Top:    sc(6),
			Right:  w - sc(6),
			Bottom: sc(28),
		},
	}

	tm.mu.Lock()
	tm.visible = append(tm.visible, tw)
	tm.byHWND[hwnd] = tw
	tm.mu.Unlock()

	procToastSetTimer.Call(hwnd, toastTimerID, toastAutoCloseMS, 0)
	tm.relayoutOnUIThread()
	procToastShowWindow.Call(hwnd, swShowNoActivate)
	procInvalidateRect.Call(hwnd, 0, 0)
}

func (tm *desktopToastManager) relayoutOnUIThread() {
	var wa winRect
	r, _, _ := procToastSystemParametersInfo.Call(spiGetWorkArea, 0, uintptr(unsafe.Pointer(&wa)), 0)
	if r == 0 {
		wa = winRect{Left: 0, Top: 0, Right: 1920, Bottom: 1040}
	}

	tm.mu.Lock()
	cards := make([]*toastWindow, len(tm.visible))
	copy(cards, tm.visible)
	tm.mu.Unlock()

	if len(cards) == 0 {
		return
	}
	margin := (16 * cards[0].dpi) / 96
	gap := (10 * cards[0].dpi) / 96
	bottomY := wa.Bottom - margin

	for _, tw := range cards {
		x := wa.Right - margin - tw.w
		y := bottomY - tw.h
		procSetWindowPos.Call(
			tw.hwnd,
			hwndTopmost,
			uintptr(x),
			uintptr(y),
			uintptr(tw.w),
			uintptr(tw.h),
			swpNoActivate,
		)
		bottomY = y - gap
	}
}

func (tm *desktopToastManager) dismissToastOnUIThread(hwnd uintptr) {
	procToastKillTimer.Call(hwnd, toastTimerID)

	tm.mu.Lock()
	delete(tm.byHWND, hwnd)
	next := tm.visible[:0]
	for _, tw := range tm.visible {
		if tw.hwnd != hwnd {
			next = append(next, tw)
		}
	}
	tm.visible = next
	tm.mu.Unlock()

	procDestroyWindow.Call(hwnd)
	tm.relayoutOnUIThread()
	tm.drainPendingOnUIThread()
}

func (tm *desktopToastManager) closeAllOnUIThread() {
	tm.mu.Lock()
	cards := make([]*toastWindow, len(tm.visible))
	copy(cards, tm.visible)
	tm.visible = nil
	tm.byHWND = make(map[uintptr]*toastWindow)
	tm.pending = nil
	host := tm.hostHWND
	tm.hostHWND = 0
	tm.mu.Unlock()

	for _, tw := range cards {
		procToastKillTimer.Call(tw.hwnd, toastTimerID)
		procDestroyWindow.Call(tw.hwnd)
	}
	if host != 0 {
		procDestroyWindow.Call(host)
	}
	procToastPostQuitMessage.Call(0)
}

func toastAccentColor(level string) uintptr {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "success":
		return rgb(0x22, 0xc5, 0x5e)
	case "warning":
		return rgb(0xf5, 0x9e, 0x0b)
	case "error":
		return rgb(0xf4, 0x3f, 0x5e)
	default:
		return rgb(0x38, 0xbd, 0xf8)
	}
}

func (tm *desktopToastManager) paintCard(tw *toastWindow) {
	var ps paintStruct
	hdc, _, _ := procBeginPaint.Call(tw.hwnd, uintptr(unsafe.Pointer(&ps)))
	if hdc == 0 {
		return
	}
	defer procEndPaint.Call(tw.hwnd, uintptr(unsafe.Pointer(&ps)))

	var rc winRect
	procGetClientRect.Call(tw.hwnd, uintptr(unsafe.Pointer(&rc)))
	w := rc.Right - rc.Left
	h := rc.Bottom - rc.Top
	if w <= 0 || h <= 0 {
		return
	}

	sc := func(px int32) int32 { return (px * tw.dpi) / 96 }

	memDC, _, _ := procCreateCompatibleDC.Call(hdc)
	memBmp, _, _ := procCreateCompatibleBitmap.Call(hdc, uintptr(w), uintptr(h))
	oldBmp, _, _ := procSelectObject.Call(memDC, memBmp)
	defer func() {
		procSelectObject.Call(memDC, oldBmp)
		procDeleteObject.Call(memBmp)
		procDeleteDC.Call(memDC)
	}()

	bgColor := rgb(0x11, 0x11, 0x14)
	if tw.hoverCard {
		bgColor = rgb(0x16, 0x16, 0x1b)
	}
	bgBrush, _, _ := procCreateSolidBrush.Call(bgColor)
	procFillRect.Call(memDC, uintptr(unsafe.Pointer(&rc)), bgBrush)
	procDeleteObject.Call(bgBrush)

	// Bar aksen warna kiri gaya Telegram/Slack.
	accent := toastAccentColor(tw.ev.Level)
	barRc := winRect{Left: 0, Top: 0, Right: sc(4), Bottom: h}
	barBrush, _, _ := procCreateSolidBrush.Call(accent)
	procFillRect.Call(memDC, uintptr(unsafe.Pointer(&barRc)), barBrush)
	procDeleteObject.Call(barBrush)

	procSetBkMode.Call(memDC, transparentBk)

	// Titik aksen kecil + label "ILA Platform"
	dotD := sc(7)
	dotX := sc(15)
	dotY := sc(13)
	dotBrush, _, _ := procCreateSolidBrush.Call(accent)
	nullPen, _, _ := procCreatePen.Call(psNull, 0, 0)
	oldB, _, _ := procSelectObject.Call(memDC, dotBrush)
	oldP, _, _ := procSelectObject.Call(memDC, nullPen)
	procEllipse.Call(memDC, uintptr(dotX), uintptr(dotY), uintptr(dotX+dotD), uintptr(dotY+dotD))
	procSelectObject.Call(memDC, oldB)
	procSelectObject.Call(memDC, oldP)
	procDeleteObject.Call(dotBrush)
	procDeleteObject.Call(nullPen)

	procSelectObject.Call(memDC, tm.fontBrand)
	procSetTextColor.Call(memDC, rgb(0xa1, 0xa1, 0xaa))
	brandRc := winRect{Left: dotX + dotD + sc(7), Top: sc(8), Right: tw.closeRect.Left - sc(4), Bottom: sc(24)}
	brandU16 := syscall.StringToUTF16("ILA Platform")
	procDrawTextW.Call(memDC, uintptr(unsafe.Pointer(&brandU16[0])), uintptr(len(brandU16)-1), uintptr(unsafe.Pointer(&brandRc)), dtLeft|dtVCenter|dtSingleLine|dtNoPrefix)

	// Tombol tutup '×'
	if tw.hoverClose {
		closeBg, _, _ := procCreateSolidBrush.Call(rgb(0x27, 0x27, 0x2a))
		np, _, _ := procCreatePen.Call(psNull, 0, 0)
		ob, _, _ := procSelectObject.Call(memDC, closeBg)
		op, _, _ := procSelectObject.Call(memDC, np)
		procRoundRect.Call(memDC, uintptr(tw.closeRect.Left), uintptr(tw.closeRect.Top), uintptr(tw.closeRect.Right), uintptr(tw.closeRect.Bottom), uintptr(sc(6)), uintptr(sc(6)))
		procSelectObject.Call(memDC, ob)
		procSelectObject.Call(memDC, op)
		procDeleteObject.Call(closeBg)
		procDeleteObject.Call(np)
	}
	procSelectObject.Call(memDC, tm.fontClose)
	if tw.hoverClose {
		procSetTextColor.Call(memDC, rgb(0xfa, 0xfa, 0xfa))
	} else {
		procSetTextColor.Call(memDC, rgb(0x71, 0x71, 0x7a))
	}
	closeU16 := syscall.StringToUTF16("×")
	closeRc := tw.closeRect
	procDrawTextW.Call(memDC, uintptr(unsafe.Pointer(&closeU16[0])), uintptr(len(closeU16)-1), uintptr(unsafe.Pointer(&closeRc)), 1|dtVCenter|dtSingleLine) // DT_CENTER=1

	// Judul notifikasi
	procSelectObject.Call(memDC, tm.fontTitle)
	procSetTextColor.Call(memDC, rgb(0xfa, 0xfa, 0xfa))
	titleRc := winRect{Left: sc(15), Top: sc(27), Right: w - sc(14), Bottom: sc(47)}
	title := strings.TrimSpace(tw.ev.Title)
	if title == "" {
		title = "Notifikasi ILA"
	}
	titleU16 := syscall.StringToUTF16(title)
	procDrawTextW.Call(memDC, uintptr(unsafe.Pointer(&titleU16[0])), uintptr(len(titleU16)-1), uintptr(unsafe.Pointer(&titleRc)), dtLeft|dtVCenter|dtSingleLine|dtEndEllipsis|dtNoPrefix)

	// Isi pesan (hingga 2 baris)
	if body := strings.TrimSpace(tw.ev.Body); body != "" {
		procSelectObject.Call(memDC, tm.fontBody)
		procSetTextColor.Call(memDC, rgb(0xb4, 0xb4, 0xbe))
		bodyRc := winRect{Left: sc(15), Top: sc(49), Right: w - sc(14), Bottom: h - sc(8)}
		bodyU16 := syscall.StringToUTF16(body)
		procDrawTextW.Call(memDC, uintptr(unsafe.Pointer(&bodyU16[0])), uintptr(len(bodyU16)-1), uintptr(unsafe.Pointer(&bodyRc)), dtLeft|dtWordBreak|dtEndEllipsis|dtNoPrefix)
	}

	procBitBlt.Call(hdc, 0, 0, uintptr(w), uintptr(h), memDC, 0, 0, srcCopy)
}

func pointInRect(x, y int32, rc winRect) bool {
	return x >= rc.Left && x <= rc.Right && y >= rc.Top && y <= rc.Bottom
}

func toastHostWndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	tm := activeToastMgr
	if tm != nil {
		switch msg {
		case wmAppToastShow:
			tm.drainPendingOnUIThread()
			return 0
		case wmAppToastCloseAll:
			tm.closeAllOnUIThread()
			return 0
		}
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
	return r
}

func toastCardWndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	tm := activeToastMgr
	if tm == nil {
		r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
		return r
	}

	tm.mu.Lock()
	tw := tm.byHWND[hwnd]
	tm.mu.Unlock()
	if tw == nil {
		r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
		return r
	}

	switch msg {
	case wmEraseBkgnd:
		return 1
	case wmPaint:
		tm.paintCard(tw)
		return 0
	case wmTimer:
		if wParam == toastTimerID {
			tm.dismissToastOnUIThread(hwnd)
			return 0
		}
	case wmMouseMove:
		if !tw.tracking {
			var tme trackMouseEventStruct
			tme.CbSize = uint32(unsafe.Sizeof(tme))
			tme.DwFlags = tmeLeave
			tme.HwndTrack = hwnd
			procTrackMouseEvent.Call(uintptr(unsafe.Pointer(&tme)))
			tw.tracking = true
		}
		x := int32(int16(lParam & 0xffff))
		y := int32(int16((lParam >> 16) & 0xffff))
		prevClose := tw.hoverClose
		prevCard := tw.hoverCard
		tw.hoverCard = true
		tw.hoverClose = pointInRect(x, y, tw.closeRect)
		if prevClose != tw.hoverClose || prevCard != tw.hoverCard {
			procInvalidateRect.Call(hwnd, 0, 0)
		}
		return 0
	case wmMouseLeave:
		tw.tracking = false
		tw.hoverCard = false
		tw.hoverClose = false
		procInvalidateRect.Call(hwnd, 0, 0)
		return 0
	case wmSetCursor:
		c, _, _ := procLoadCursorW.Call(0, idcHand)
		procSetCursor.Call(c)
		return 1
	case wmLButtonUpToast:
		x := int32(int16(lParam & 0xffff))
		y := int32(int16((lParam >> 16) & 0xffff))
		isClose := pointInRect(x, y, tw.closeRect)
		targetURL := tw.ev.URL
		tm.dismissToastOnUIThread(hwnd)
		if !isClose && tm.onClick != nil {
			go tm.onClick(targetURL)
		}
		return 0
	}

	r, _, _ := procDefWindowProcW.Call(hwnd, uintptr(msg), wParam, lParam)
	return r
}
