//go:build windows

package main

import (
	"errors"
	"os/exec"
	"syscall"
	"unsafe"
)

var (
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	procCreateMutex = kernel32.NewProc("CreateMutexW")
)

const errAlreadyExists = 183

func acquireSingleInstance() (func(), error) {
	name, err := syscall.UTF16PtrFromString("Local\\RekaviaConnectorSingleInstance")
	if err != nil {
		return func() {}, err
	}
	h, _, lastErr := procCreateMutex.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 {
		return func() {}, lastErr
	}
	if errno, ok := lastErr.(syscall.Errno); ok && errno == errAlreadyExists {
		_ = syscall.CloseHandle(syscall.Handle(h))
		return func() {}, errors.New("Rekavia Desktop Connector sudah berjalan di perangkat ini")
	}
	return func() {
		_ = syscall.CloseHandle(syscall.Handle(h))
	}, nil
}

func openBrowser(url string) {
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}
