//go:build windows

package store

import (
	"fmt"
	"syscall"
	"unsafe"
)

var (
	dllCrypt32           = syscall.NewLazyDLL("crypt32.dll")
	dllKernel32          = syscall.NewLazyDLL("kernel32.dll")
	procCryptProtectData = dllCrypt32.NewProc("CryptProtectData")
	procCryptUnprotect   = dllCrypt32.NewProc("CryptUnprotectData")
	procLocalFree        = dllKernel32.NewProc("LocalFree")
)

type dataBlob struct {
	cbData uint32
	pbData *byte
}

func newBlob(d []byte) *dataBlob {
	if len(d) == 0 {
		return &dataBlob{}
	}
	return &dataBlob{
		cbData: uint32(len(d)),
		pbData: &d[0],
	}
}

func (b *dataBlob) toBytes() []byte {
	if b.cbData == 0 || b.pbData == nil {
		return nil
	}
	out := make([]byte, b.cbData)
	src := unsafe.Slice(b.pbData, b.cbData)
	copy(out, src)
	return out
}

// SetMasterKey adalah no-op di Windows karena enkripsi selalu memakai Windows DPAPI.
func SetMasterKey(_ []byte) {}

// protectBytes mengenkripsi data dengan Windows DPAPI (terikat user Windows lokal).
func protectBytes(plain []byte) ([]byte, error) {
	var out dataBlob
	r, _, err := procCryptProtectData.Call(
		uintptr(unsafe.Pointer(newBlob(plain))),
		0,
		0,
		0,
		0,
		0x1, // CRYPTPROTECT_UI_FORBIDDEN
		uintptr(unsafe.Pointer(&out)),
	)
	if r == 0 {
		return nil, fmt.Errorf("DPAPI protect gagal: %w", err)
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(out.pbData)))
	return out.toBytes(), nil
}

// unprotectBytes mendekripsi data DPAPI milik user Windows yang sedang login.
func unprotectBytes(cipher []byte) ([]byte, error) {
	var out dataBlob
	r, _, err := procCryptUnprotect.Call(
		uintptr(unsafe.Pointer(newBlob(cipher))),
		0,
		0,
		0,
		0,
		0x1, // CRYPTPROTECT_UI_FORBIDDEN
		uintptr(unsafe.Pointer(&out)),
	)
	if r == 0 {
		return nil, fmt.Errorf("DPAPI unprotect gagal: %w", err)
	}
	defer procLocalFree.Call(uintptr(unsafe.Pointer(out.pbData)))
	return out.toBytes(), nil
}
