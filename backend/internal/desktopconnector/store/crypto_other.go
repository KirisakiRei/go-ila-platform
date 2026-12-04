//go:build !windows

package store

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"os"
	"sync"
)

var (
	masterKeyMu sync.RWMutex
	masterKey   []byte
)

// SetMasterKey menetapkan kunci AES-256 (32 byte) dari keystore platform (mis. Android Keystore).
func SetMasterKey(key []byte) {
	masterKeyMu.Lock()
	defer masterKeyMu.Unlock()
	if len(key) == 0 {
		masterKey = nil
		return
	}
	sum := sha256.Sum256(key)
	masterKey = append([]byte(nil), sum[:]...)
}

func machineKey() []byte {
	masterKeyMu.RLock()
	if len(masterKey) == 32 {
		out := append([]byte(nil), masterKey...)
		masterKeyMu.RUnlock()
		return out
	}
	masterKeyMu.RUnlock()

	host, _ := os.Hostname()
	user := os.Getenv("USER")
	sum := sha256.Sum256([]byte("rekavia-desktop:" + host + ":" + user))
	return sum[:]
}

func protectBytes(plain []byte) ([]byte, error) {
	block, err := aes.NewCipher(machineKey())
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return aead.Seal(nonce, nonce, plain, nil), nil
}

func unprotectBytes(ciphertext []byte) ([]byte, error) {
	block, err := aes.NewCipher(machineKey())
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	ns := aead.NonceSize()
	if len(ciphertext) < ns {
		return nil, errors.New("ciphertext korup")
	}
	return aead.Open(nil, ciphertext[:ns], ciphertext[ns:], nil)
}
