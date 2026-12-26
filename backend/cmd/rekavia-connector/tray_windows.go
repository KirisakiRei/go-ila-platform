//go:build windows

package main

import (
	"sync/atomic"
	"syscall"
	"unsafe"

	"ila/backend/internal/desktopconnector/engine"
)

var (
	modKernel32          = syscall.NewLazyDLL("kernel32.dll")
	modShell32           = syscall.NewLazyDLL("shell32.dll")
	procGetModuleHandleW = modKernel32.NewProc("GetModuleHandleW")
	procShellNotifyIconW = modShell32.NewProc("Shell_NotifyIconW")

	procLoadImageW          = modUser32.NewProc("LoadImageW")
	procSetWindowLongPtrW   = modUser32.NewProc("SetWindowLongPtrW")
	procCallWindowProcW     = modUser32.NewProc("CallWindowProcW")
	procShowWindow          = modUser32.NewProc("ShowWindow")
	procSetForegroundWindow = modUser32.NewProc("SetForegroundWindow")
	procCreatePopupMenu     = modUser32.NewProc("CreatePopupMenu")
	procAppendMenuW         = modUser32.NewProc("AppendMenuW")
	procSetMenuDefaultItem  = modUser32.NewProc("SetMenuDefaultItem")
	procTrackPopupMenu      = modUser32.NewProc("TrackPopupMenu")
	procDestroyMenu         = modUser32.NewProc("DestroyMenu")
	procGetCursorPos        = modUser32.NewProc("GetCursorPos")
	procSendMessageW        = modUser32.NewProc("SendMessageW")
)

const (
	wmNull        = 0x0000
	wmClose       = 0x0010
	wmSetIcon     = 0x0080
	wmLButtonUp   = 0x0202
	wmLButtonDbl  = 0x0203
	wmRButtonUp   = 0x0205
	wmContextMenu = 0x007B
	wmAppTray     = 0x8000 + 1

	swHide    = 0
	swShow    = 5
	swRestore = 9

	iconSmall = 0
	iconBig   = 1
	imageIcon = 1
	lrDefault = 0x00008040 // LR_DEFAULTSIZE | LR_SHARED

	nimAdd    = 0x00000000
	nimModify = 0x00000001
	nimDelete = 0x00000002

	nifMessage = 0x00000001
	nifIcon    = 0x00000002
	nifTip     = 0x00000004
	nifInfo    = 0x00000010
	niifInfo   = 0x00000001

	mfString    = 0x00000000
	mfSeparator = 0x00000800
	mfChecked   = 0x00000008

	tpmRightButton = 0x0002
	tpmReturnCmd   = 0x0100
	tpmNonotify    = 0x0080
	tpmBottomAlign = 0x0020

	menuIDOpen      = 1001
	menuIDPause     = 1002
	menuIDAutoStart = 1003
	menuIDStartMin  = 1004
	menuIDShortcuts = 1005
	menuIDQuit      = 1006
	menuIDUpdate    = 1007
)

type point struct {
	X int32
	Y int32
}

type notifyIconDataW struct {
	cbSize           uint32
	hWnd             uintptr
	uID              uint32
	uFlags           uint32
	uCallbackMessage uint32
	hIcon            uintptr
	szTip            [128]uint16
	dwState          uint32
	dwStateMask      uint32
	szInfo           [256]uint16
	uVersion         uint32
	szInfoTitle      [64]uint16
	dwInfoFlags      uint32
	guidItem         [16]byte
	hBalloonIcon     uintptr
}

type trayCallbacks struct {
	isPaused        func() bool
	togglePaused    func()
	isAutoStart     func() bool
	toggleAutoStart func()
	isStartMin      func() bool
	toggleStartMin  func()
	createShortcuts func()
	listAccounts    func() []engine.WorkerStatus
	updateMenuLabel func() string
	onUpdateAction  func()
	onQuit          func()
}

type trayController struct {
	hwnd            uintptr
	hIcon           uintptr
	origWndProc     uintptr
	showMsg         uint32
	quitMsg         uint32
	taskbarCreated  uint32
	cb              trayCallbacks
	balloonShown    atomic.Bool
	exiting         atomic.Bool
	wndProcCallback uintptr
}

var activeTray *trayController

func copyUTF16(dst []uint16, s string) {
	u, err := syscall.UTF16FromString(s)
	if err != nil {
		return
	}
	n := len(u)
	if n > len(dst) {
		n = len(dst)
		u[n-1] = 0
	}
	copy(dst, u[:n])
}

func loadEmbeddedAppIcon() uintptr {
	hInst, _, _ := procGetModuleHandleW.Call(0)
	icon, _, _ := procLoadImageW.Call(hInst, 1, imageIcon, 0, 0, lrDefault)
	return icon
}

func installTray(hwnd uintptr, cb trayCallbacks) *trayController {
	icon := loadEmbeddedAppIcon()
	if icon != 0 {
		procSendMessageW.Call(hwnd, wmSetIcon, iconBig, icon)
		procSendMessageW.Call(hwnd, wmSetIcon, iconSmall, icon)
	}

	tbName, _ := syscall.UTF16PtrFromString("TaskbarCreated")
	tbMsg, _, _ := procRegisterWindowMsgW.Call(uintptr(unsafe.Pointer(tbName)))

	tc := &trayController{
		hwnd:           hwnd,
		hIcon:          icon,
		showMsg:        showWindowMessageID(),
		quitMsg:        quitInstanceMessageID(),
		taskbarCreated: uint32(tbMsg),
		cb:             cb,
	}
	activeTray = tc

	tc.wndProcCallback = syscall.NewCallback(trayWndProc)
	gwlWndProc := ^uintptr(3) // GWLP_WNDPROC (-4)
	orig, _, _ := procSetWindowLongPtrW.Call(hwnd, gwlWndProc, tc.wndProcCallback)
	tc.origWndProc = orig

	tc.addIcon()
	return tc
}

func (tc *trayController) addIcon() {
	var nid notifyIconDataW
	nid.cbSize = uint32(unsafe.Sizeof(nid))
	nid.hWnd = tc.hwnd
	nid.uID = 1
	nid.uFlags = nifMessage | nifIcon | nifTip
	nid.uCallbackMessage = wmAppTray
	nid.hIcon = tc.hIcon
	copyUTF16(nid.szTip[:], "ILA Platform — Local Connector")
	procShellNotifyIconW.Call(nimAdd, uintptr(unsafe.Pointer(&nid)))
}

func (tc *trayController) updateTooltip(text string) {
	var nid notifyIconDataW
	nid.cbSize = uint32(unsafe.Sizeof(nid))
	nid.hWnd = tc.hwnd
	nid.uID = 1
	nid.uFlags = nifTip
	copyUTF16(nid.szTip[:], text)
	procShellNotifyIconW.Call(nimModify, uintptr(unsafe.Pointer(&nid)))
}

func (tc *trayController) showBalloon(title, message string) {
	var nid notifyIconDataW
	nid.cbSize = uint32(unsafe.Sizeof(nid))
	nid.hWnd = tc.hwnd
	nid.uID = 1
	nid.uFlags = nifInfo
	nid.dwInfoFlags = niifInfo
	copyUTF16(nid.szInfoTitle[:], title)
	copyUTF16(nid.szInfo[:], message)
	procShellNotifyIconW.Call(nimModify, uintptr(unsafe.Pointer(&nid)))
}

func (tc *trayController) removeIcon() {
	destroyCustomTrayPopup()
	var nid notifyIconDataW
	nid.cbSize = uint32(unsafe.Sizeof(nid))
	nid.hWnd = tc.hwnd
	nid.uID = 1
	procShellNotifyIconW.Call(nimDelete, uintptr(unsafe.Pointer(&nid)))
}

func (tc *trayController) showMainWindow() {
	procShowWindow.Call(tc.hwnd, swRestore)
	procShowWindow.Call(tc.hwnd, swShow)
	procSetForegroundWindow.Call(tc.hwnd)
}

func (tc *trayController) hideMainWindow() {
	procShowWindow.Call(tc.hwnd, swHide)
}

func (tc *trayController) showContextMenu() {
	showCustomTrayPopup(tc)
}

func (tc *trayController) showNativeContextMenu() {
	hMenu, _, _ := procCreatePopupMenu.Call()
	if hMenu == 0 {
		return
	}
	defer procDestroyMenu.Call(hMenu)

	appendItem := func(flags uintptr, id uintptr, label string) {
		if flags&mfSeparator != 0 {
			procAppendMenuW.Call(hMenu, mfSeparator, 0, 0)
			return
		}
		p, _ := syscall.UTF16PtrFromString(label)
		procAppendMenuW.Call(hMenu, flags, id, uintptr(unsafe.Pointer(p)))
	}

	appendItem(mfString, menuIDOpen, "Buka ILA Platform")
	procSetMenuDefaultItem.Call(hMenu, menuIDOpen, 0)
	appendItem(mfSeparator, 0, "")

	if tc.cb.isPaused() {
		appendItem(mfString, menuIDPause, "Lanjutkan Eksekusi")
	} else {
		appendItem(mfString, menuIDPause, "Jeda Eksekusi")
	}

	autoFlags := uintptr(mfString)
	if tc.cb.isAutoStart() {
		autoFlags |= mfChecked
	}
	appendItem(autoFlags, menuIDAutoStart, "Jalankan saat startup")

	minFlags := uintptr(mfString)
	if tc.cb.isStartMin() {
		minFlags |= mfChecked
	}
	appendItem(minFlags, menuIDStartMin, "Mulai di latar belakang")

	appendItem(mfSeparator, 0, "")
	appendItem(mfString, menuIDShortcuts, "Buat Shortcut")
	if tc.cb.updateMenuLabel != nil {
		if lbl := tc.cb.updateMenuLabel(); lbl != "" {
			appendItem(mfString, menuIDUpdate, lbl)
		}
	}
	appendItem(mfSeparator, 0, "")
	appendItem(mfString, menuIDQuit, "Tutup Aplikasi")

	var pt point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	procSetForegroundWindow.Call(tc.hwnd)

	cmd, _, _ := procTrackPopupMenu.Call(
		hMenu,
		tpmRightButton|tpmReturnCmd|tpmNonotify|tpmBottomAlign,
		uintptr(pt.X),
		uintptr(pt.Y),
		0,
		tc.hwnd,
		0,
	)
	procPostMessageW.Call(tc.hwnd, wmNull, 0, 0)

	switch cmd {
	case menuIDOpen:
		tc.showMainWindow()
	case menuIDPause:
		tc.cb.togglePaused()
		if tc.cb.isPaused() {
			tc.updateTooltip("ILA Platform — Dijeda")
		} else {
			tc.updateTooltip("ILA Platform — Konektor Aktif")
		}
	case menuIDAutoStart:
		tc.cb.toggleAutoStart()
	case menuIDStartMin:
		tc.cb.toggleStartMin()
	case menuIDShortcuts:
		tc.cb.createShortcuts()
		tc.showBalloon("Shortcut Dibuat", "Shortcut ILA Platform sudah ditambahkan ke Desktop dan Start Menu.")
	case menuIDUpdate:
		if tc.cb.onUpdateAction != nil {
			tc.cb.onUpdateAction()
		}
	case menuIDQuit:
		tc.exiting.Store(true)
		tc.removeIcon()
		tc.cb.onQuit()
	}
}

func trayWndProc(hwnd uintptr, msg uint32, wParam, lParam uintptr) uintptr {
	tc := activeTray
	if tc == nil {
		return 0
	}

	// Saat user klik tombol X: sembunyikan jendela ke System Tray (jangan matikan konektor).
	if msg == wmClose && !tc.exiting.Load() {
		tc.hideMainWindow()
		if tc.balloonShown.CompareAndSwap(false, true) {
			tc.showBalloon(
				"ILA Platform tetap aktif",
				"Aplikasi tetap berjalan di pojok taskbar. Klik kanan ikon ILA untuk menjeda atau menutup aplikasi.",
			)
		}
		return 0
	}

	if msg == wmAppTray {
		ev := uint32(lParam & 0xffff)
		switch ev {
		case wmLButtonUp, wmLButtonDbl:
			tc.showMainWindow()
		case wmRButtonUp, wmContextMenu:
			tc.showContextMenu()
		}
		return 0
	}

	if tc.showMsg != 0 && msg == tc.showMsg {
		tc.showMainWindow()
		return 0
	}

	if tc.quitMsg != 0 && msg == tc.quitMsg {
		tc.exiting.Store(true)
		tc.removeIcon()
		if tc.cb.onQuit != nil {
			tc.cb.onQuit()
		}
		return 0
	}

	if tc.taskbarCreated != 0 && msg == tc.taskbarCreated {
		tc.addIcon()
		return 0
	}

	r, _, _ := procCallWindowProcW.Call(tc.origWndProc, hwnd, uintptr(msg), wParam, lParam)
	return r
}
