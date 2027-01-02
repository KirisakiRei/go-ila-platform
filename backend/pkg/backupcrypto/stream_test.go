package backupcrypto

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"testing"
	"time"
)

func TestEncryptDecryptRoundTripMultiChunk(t *testing.T) {
	plain := make([]byte, DefaultChunkSize*2+12345)
	if _, err := rand.Read(plain); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(plain)
	meta := HeaderMeta{
		MasterKeyVersion: 2,
		SourceFilename:   "ila-20270102T000000Z.dump",
		CreatedAt:        time.Date(2027, 1, 2, 0, 0, 0, 0, time.UTC),
		PlainSize:        int64(len(plain)),
		PlainSHA256:      hex.EncodeToString(sum[:]),
	}
	passphrase := "passphrase-kuat-minimal-16-karakter"

	var enc bytes.Buffer
	if err := EncryptStream(&enc, bytes.NewReader(plain), passphrase, meta); err != nil {
		t.Fatalf("EncryptStream error: %v", err)
	}

	hdrOnly, err := ReadHeader(bytes.NewReader(enc.Bytes()))
	if err != nil {
		t.Fatalf("ReadHeader error: %v", err)
	}
	if hdrOnly.MasterKeyVersion != 2 || hdrOnly.SourceFilename != meta.SourceFilename {
		t.Fatalf("header tidak cocok: %+v", hdrOnly)
	}

	var dec bytes.Buffer
	hdr, err := DecryptStream(&dec, bytes.NewReader(enc.Bytes()), passphrase)
	if err != nil {
		t.Fatalf("DecryptStream error: %v", err)
	}
	if !bytes.Equal(dec.Bytes(), plain) {
		t.Fatal("plaintext hasil dekripsi tidak sama")
	}
	if hdr.PlainSHA256 != meta.PlainSHA256 {
		t.Fatalf("sha256 header mismatch: got %s want %s", hdr.PlainSHA256, meta.PlainSHA256)
	}
}

func TestEncryptRejectsShortPassphrase(t *testing.T) {
	var enc bytes.Buffer
	err := EncryptStream(&enc, bytes.NewReader([]byte("abc")), "pendek", HeaderMeta{})
	if !errors.Is(err, ErrPassphraseTooShort) {
		t.Fatalf("ingin ErrPassphraseTooShort, dapat %v", err)
	}
}

func TestDecryptRejectsWrongPassphrase(t *testing.T) {
	plain := []byte("data rahasia backup postgres")
	sum := sha256.Sum256(plain)
	var enc bytes.Buffer
	if err := EncryptStream(&enc, bytes.NewReader(plain), "passphrase-benar-123456", HeaderMeta{
		PlainSize:   int64(len(plain)),
		PlainSHA256: hex.EncodeToString(sum[:]),
	}); err != nil {
		t.Fatal(err)
	}

	var dec bytes.Buffer
	if _, err := DecryptStream(&dec, bytes.NewReader(enc.Bytes()), "passphrase-salah-123456"); !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("ingin ErrDecryptFailed, dapat %v", err)
	}
}

func TestDecryptRejectsTamperedHeaderAndCiphertext(t *testing.T) {
	plain := bytes.Repeat([]byte("PGDMP-DATA-"), 8000)
	sum := sha256.Sum256(plain)
	pass := "passphrase-uji-korup-12345"

	var enc bytes.Buffer
	if err := EncryptStream(&enc, bytes.NewReader(plain), pass, HeaderMeta{
		MasterKeyVersion: 1,
		SourceFilename:   "ila-20270102T000000Z.dump",
		PlainSize:        int64(len(plain)),
		PlainSHA256:      hex.EncodeToString(sum[:]),
	}); err != nil {
		t.Fatal(err)
	}

	tampered := append([]byte(nil), enc.Bytes()...)
	tampered[len(tampered)-25] ^= 0xFF
	var out bytes.Buffer
	if _, err := DecryptStream(&out, bytes.NewReader(tampered), pass); !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("ciphertext korup harus gagal, dapat %v", err)
	}

	hdrTampered := bytes.Replace(enc.Bytes(), []byte(`"master_key_version":1`), []byte(`"master_key_version":9`), 1)
	if !bytes.Equal(hdrTampered, enc.Bytes()) {
		out.Reset()
		if _, err := DecryptStream(&out, bytes.NewReader(hdrTampered), pass); !errors.Is(err, ErrDecryptFailed) {
			t.Fatalf("header dimodifikasi harus gagal, dapat %v", err)
		}
	}
}

func TestDecryptRejectsTruncatedFinalChunk(t *testing.T) {
	plain := make([]byte, DefaultChunkSize+500)
	if _, err := rand.Read(plain); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(plain)
	pass := "passphrase-uji-trunc-12345"

	var enc bytes.Buffer
	if err := EncryptStream(&enc, bytes.NewReader(plain), pass, HeaderMeta{
		PlainSize:   int64(len(plain)),
		PlainSHA256: hex.EncodeToString(sum[:]),
	}); err != nil {
		t.Fatal(err)
	}

	raw := enc.Bytes()
	hdrLen := int(binary.BigEndian.Uint16(raw[4:6]))
	chunk1Offset := 6 + hdrLen
	chunk1Len := int(binary.BigEndian.Uint32(raw[chunk1Offset : chunk1Offset+4]))
	truncated := raw[:chunk1Offset+4+chunk1Len]

	var out bytes.Buffer
	if _, err := DecryptStream(&out, bytes.NewReader(truncated), pass); !errors.Is(err, ErrDecryptFailed) {
		t.Fatalf("pemotongan chunk akhir harus ditolak, dapat %v", err)
	}
}
