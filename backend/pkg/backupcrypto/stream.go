// Package backupcrypto menerapkan enkripsi streaming chunked AEAD v1 (.ila.enc)
// untuk arsip backup database ILA (plans/41 §3).
//
// Format binary:
//
//	[4 byte]  Magic: "ILA1"
//	[2 byte]  HeaderLen (uint16 big-endian, maks 8192 byte)
//	[N byte]  HeaderJSON (UTF-8)
//	[Chunks]: berulang hingga EOF
//	  [4 byte] CipherLen (uint32 big-endian)
//	  [M byte] AES-256-GCM ciphertext + 16-byte authentication tag
package backupcrypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"

	"golang.org/x/crypto/argon2"
)

const (
	// FormatVersion adalah versi format arsip .ila.enc yang didukung.
	FormatVersion = 1
	// MagicBytes menandai awal berkas arsip terenkripsi ILA v1.
	MagicBytes = "ILA1"
	// MaxHeaderBytes membatasi ukuran header JSON agar berkas rusak tidak
	// memicu alokasi memori berlebih.
	MaxHeaderBytes = 8192
	// DefaultChunkSize adalah ukuran potongan plaintext (64 KiB).
	DefaultChunkSize = 64 * 1024
	// MaxChunkSize membatasi ukuran chunk yang diterima saat dekripsi (1 MiB).
	MaxChunkSize = 1024 * 1024
	// MinPassphraseLen adalah panjang minimum passphrase enkripsi admin.
	MinPassphraseLen = 16

	defaultKDFTime   uint32 = 3
	defaultKDFMemKiB uint32 = 32 * 1024 // 32 MiB
	defaultKDFPar    uint8  = 1
	maxKDFMemKiB     uint32 = 128 * 1024
	maxKDFTime       uint32 = 10
	saltBytes               = 16
	noncePrefixBytes        = 8
	aesKeyBytes             = 32
)

var (
	// ErrInvalidFormat menandakan header atau magic berkas .ila.enc tidak valid.
	ErrInvalidFormat = errors.New("format arsip .ila.enc tidak valid")
	// ErrDecryptFailed menandakan passphrase salah, file terpotong, atau korup.
	ErrDecryptFailed = errors.New("dekripsi arsip gagal: passphrase salah atau berkas rusak")
	// ErrPassphraseTooShort menandakan passphrase di bawah batas keamanan.
	ErrPassphraseTooShort = errors.New("passphrase minimal 16 karakter")
)

// HeaderMeta adalah metadata domain yang ditulis ke dalam header .ila.enc.
type HeaderMeta struct {
	MasterKeyVersion int
	SourceFilename   string
	CreatedAt        time.Time
	PlainSize        int64
	PlainSHA256      string
}

// Header adalah struktur HeaderJSON di dalam berkas .ila.enc.
type Header struct {
	Version          int    `json:"v"`
	KDF              string `json:"kdf"`
	KDFTime          uint32 `json:"kdf_t"`
	KDFMemoryKiB     uint32 `json:"kdf_m_kib"`
	KDFParallelism   uint8  `json:"kdf_p"`
	SaltB64          string `json:"salt_b64"`
	NoncePrefixB64   string `json:"nonce_prefix_b64"`
	ChunkSize        int    `json:"chunk_size"`
	MasterKeyVersion int    `json:"master_key_version"`
	SourceFilename   string `json:"source_filename"`
	CreatedAt        string `json:"created_at"`
	PlainSize        int64  `json:"plain_size"`
	PlainSHA256      string `json:"plain_sha256"`
}

// EncryptStream mengenkripsi aliran src ke dst secara streaming per 64 KiB
// menggunakan Argon2id + AES-256-GCM. Passphrase tidak pernah ditulis ke dst.
func EncryptStream(dst io.Writer, src io.Reader, passphrase string, meta HeaderMeta) error {
	if len(passphrase) < MinPassphraseLen {
		return ErrPassphraseTooShort
	}

	salt := make([]byte, saltBytes)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return fmt.Errorf("membuat salt: %w", err)
	}
	noncePrefix := make([]byte, noncePrefixBytes)
	if _, err := io.ReadFull(rand.Reader, noncePrefix); err != nil {
		return fmt.Errorf("membuat nonce prefix: %w", err)
	}

	created := meta.CreatedAt
	if created.IsZero() {
		created = time.Now().UTC()
	}

	hdr := Header{
		Version:          FormatVersion,
		KDF:              "argon2id",
		KDFTime:          defaultKDFTime,
		KDFMemoryKiB:     defaultKDFMemKiB,
		KDFParallelism:   defaultKDFPar,
		SaltB64:          base64.StdEncoding.EncodeToString(salt),
		NoncePrefixB64:   base64.StdEncoding.EncodeToString(noncePrefix),
		ChunkSize:        DefaultChunkSize,
		MasterKeyVersion: meta.MasterKeyVersion,
		SourceFilename:   meta.SourceFilename,
		CreatedAt:        created.UTC().Format(time.RFC3339),
		PlainSize:        meta.PlainSize,
		PlainSHA256:      meta.PlainSHA256,
	}

	hdrBytes, err := json.Marshal(hdr)
	if err != nil {
		return fmt.Errorf("encode header: %w", err)
	}
	if len(hdrBytes) > MaxHeaderBytes {
		return fmt.Errorf("header terlalu besar (%d byte)", len(hdrBytes))
	}

	key := argon2.IDKey([]byte(passphrase), salt, hdr.KDFTime, hdr.KDFMemoryKiB, hdr.KDFParallelism, aesKeyBytes)
	defer clear(key)

	block, err := aes.NewCipher(key)
	if err != nil {
		return fmt.Errorf("membuat cipher AES: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return fmt.Errorf("membuat GCM: %w", err)
	}

	var prefix [6]byte
	copy(prefix[0:4], MagicBytes)
	binary.BigEndian.PutUint16(prefix[4:6], uint16(len(hdrBytes)))
	if _, err := dst.Write(prefix[:]); err != nil {
		return err
	}
	if _, err := dst.Write(hdrBytes); err != nil {
		return err
	}

	// Baca chunkSize + 1 byte agar tahu apakah masih ada chunk berikutnya
	// tanpa memuat seluruh berkas ke memori.
	buf := make([]byte, DefaultChunkSize+1)
	carry := 0
	var chunkIdx uint32
	var lenBuf [4]byte
	nonce := make([]byte, 12)
	copy(nonce[:noncePrefixBytes], noncePrefix)
	aad := make([]byte, len(hdrBytes)+5)
	copy(aad, hdrBytes)

	for {
		n, readErr := readFullOrEOF(src, buf[carry:])
		total := carry + n
		if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
			return readErr
		}

		hasMore := total > DefaultChunkSize
		var plain []byte
		if hasMore {
			plain = buf[:DefaultChunkSize]
		} else {
			plain = buf[:total]
		}

		binary.BigEndian.PutUint32(nonce[noncePrefixBytes:], chunkIdx)
		binary.BigEndian.PutUint32(aad[len(hdrBytes):len(hdrBytes)+4], chunkIdx)
		if hasMore {
			aad[len(hdrBytes)+4] = 0x00
		} else {
			aad[len(hdrBytes)+4] = 0x01
		}

		ct := gcm.Seal(nil, nonce, plain, aad)
		binary.BigEndian.PutUint32(lenBuf[:], uint32(len(ct)))
		if _, err := dst.Write(lenBuf[:]); err != nil {
			return err
		}
		if _, err := dst.Write(ct); err != nil {
			return err
		}

		if !hasMore {
			break
		}
		buf[0] = buf[DefaultChunkSize]
		carry = 1
		chunkIdx++
	}

	return nil
}

// ReadHeader membaca dan memvalidasi header .ila.enc tanpa mendekripsi payload.
func ReadHeader(src io.Reader) (*Header, error) {
	hdr, _, err := readHeaderRaw(src)
	return hdr, err
}

// DecryptStream mendekripsi aliran .ila.enc dari src ke dst secara streaming,
// sekaligus memverifikasi autentikasi setiap chunk, ukuran plaintext, dan SHA-256.
func DecryptStream(dst io.Writer, src io.Reader, passphrase string) (*Header, error) {
	if passphrase == "" {
		return nil, ErrDecryptFailed
	}

	hdr, hdrBytes, err := readHeaderRaw(src)
	if err != nil {
		return nil, err
	}

	salt, err := base64.StdEncoding.DecodeString(hdr.SaltB64)
	if err != nil || len(salt) != saltBytes {
		return nil, ErrInvalidFormat
	}
	noncePrefix, err := base64.StdEncoding.DecodeString(hdr.NoncePrefixB64)
	if err != nil || len(noncePrefix) != noncePrefixBytes {
		return nil, ErrInvalidFormat
	}

	key := argon2.IDKey([]byte(passphrase), salt, hdr.KDFTime, hdr.KDFMemoryKiB, hdr.KDFParallelism, aesKeyBytes)
	defer clear(key)

	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("membuat cipher AES: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("membuat GCM: %w", err)
	}

	maxCipherLen := uint32(hdr.ChunkSize + gcm.Overhead())
	minCipherLen := uint32(gcm.Overhead())

	var nextLenBuf [4]byte
	if _, err := io.ReadFull(src, nextLenBuf[:]); err != nil {
		return nil, ErrDecryptFailed
	}
	curLen := binary.BigEndian.Uint32(nextLenBuf[:])

	nonce := make([]byte, 12)
	copy(nonce[:noncePrefixBytes], noncePrefix)
	aad := make([]byte, len(hdrBytes)+5)
	copy(aad, hdrBytes)

	hasher := sha256.New()
	var totalWritten int64
	var chunkIdx uint32

	for {
		if curLen < minCipherLen || curLen > maxCipherLen {
			return nil, ErrDecryptFailed
		}
		ct := make([]byte, curLen)
		if _, err := io.ReadFull(src, ct); err != nil {
			return nil, ErrDecryptFailed
		}

		// Intip 4 byte panjang chunk berikutnya untuk menentukan is_final.
		// Karena is_final diikat dalam AAD, pemotongan chunk akhir pasti gagal GCM.
		nPeek, peekErr := io.ReadFull(src, nextLenBuf[:])
		isFinal := false
		switch {
		case errors.Is(peekErr, io.EOF) && nPeek == 0:
			isFinal = true
		case peekErr == nil:
			isFinal = false
		default:
			return nil, ErrDecryptFailed
		}

		binary.BigEndian.PutUint32(nonce[noncePrefixBytes:], chunkIdx)
		binary.BigEndian.PutUint32(aad[len(hdrBytes):len(hdrBytes)+4], chunkIdx)
		if isFinal {
			aad[len(hdrBytes)+4] = 0x01
		} else {
			aad[len(hdrBytes)+4] = 0x00
		}

		plain, err := gcm.Open(nil, nonce, ct, aad)
		if err != nil {
			return nil, ErrDecryptFailed
		}
		if len(plain) > 0 {
			if _, err := dst.Write(plain); err != nil {
				return nil, err
			}
			_, _ = hasher.Write(plain)
			totalWritten += int64(len(plain))
		}

		if isFinal {
			break
		}
		curLen = binary.BigEndian.Uint32(nextLenBuf[:])
		chunkIdx++
	}

	if hdr.PlainSize >= 0 && totalWritten != hdr.PlainSize {
		return nil, ErrDecryptFailed
	}
	if hdr.PlainSHA256 != "" {
		gotSHA := hex.EncodeToString(hasher.Sum(nil))
		if gotSHA != hdr.PlainSHA256 {
			return nil, ErrDecryptFailed
		}
	}

	return hdr, nil
}

func readHeaderRaw(src io.Reader) (*Header, []byte, error) {
	var prefix [6]byte
	if _, err := io.ReadFull(src, prefix[:]); err != nil {
		return nil, nil, ErrInvalidFormat
	}
	if string(prefix[0:4]) != MagicBytes {
		return nil, nil, ErrInvalidFormat
	}
	hdrLen := int(binary.BigEndian.Uint16(prefix[4:6]))
	if hdrLen == 0 || hdrLen > MaxHeaderBytes {
		return nil, nil, ErrInvalidFormat
	}
	hdrBytes := make([]byte, hdrLen)
	if _, err := io.ReadFull(src, hdrBytes); err != nil {
		return nil, nil, ErrInvalidFormat
	}

	var hdr Header
	if err := json.Unmarshal(hdrBytes, &hdr); err != nil {
		return nil, nil, ErrInvalidFormat
	}
	if hdr.Version != FormatVersion || hdr.KDF != "argon2id" {
		return nil, nil, ErrInvalidFormat
	}
	if hdr.KDFTime == 0 || hdr.KDFTime > maxKDFTime ||
		hdr.KDFMemoryKiB == 0 || hdr.KDFMemoryKiB > maxKDFMemKiB ||
		hdr.KDFParallelism == 0 || hdr.KDFParallelism > 4 {
		return nil, nil, ErrInvalidFormat
	}
	if hdr.ChunkSize <= 0 || hdr.ChunkSize > MaxChunkSize {
		return nil, nil, ErrInvalidFormat
	}

	return &hdr, hdrBytes, nil
}

func readFullOrEOF(r io.Reader, buf []byte) (int, error) {
	total := 0
	for total < len(buf) {
		n, err := r.Read(buf[total:])
		total += n
		if err != nil {
			return total, err
		}
	}
	return total, nil
}
