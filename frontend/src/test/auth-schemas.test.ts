import { describe, expect, it } from 'vitest'
import {
  evaluatePasswordRules,
  loginSchema,
  registerEmailSchema,
  registerSchema,
} from '@/features/auth/schemas'

describe('loginSchema', () => {
  it('menerima email dan password yang sah', () => {
    const result = loginSchema.safeParse({
      identifier: 'budi@example.com',
      password: 'apa-saja',
      rememberMe: true,
    })
    expect(result.success).toBe(true)
  })

  // Satu kolom masuk harus menerima username juga, bukan hanya email.
  it('menerima username pada kolom yang sama', () => {
    const result = loginSchema.safeParse({
      identifier: 'budi_santoso',
      password: 'apa-saja',
      rememberMe: false,
    })
    expect(result.success).toBe(true)
  })

  it('menolak username yang memuat spasi', () => {
    const result = loginSchema.safeParse({
      identifier: 'budi santoso',
      password: 'apa-saja',
      rememberMe: true,
    })
    expect(result.success).toBe(false)
  })

  it('menolak password kosong', () => {
    const result = loginSchema.safeParse({
      identifier: 'budi@example.com',
      password: '',
      rememberMe: true,
    })
    expect(result.success).toBe(false)
  })
})

describe('registerEmailSchema', () => {
  it('menerima email valid dan menolak format salah', () => {
    expect(registerEmailSchema.safeParse({ email: 'ryan@example.com' }).success).toBe(true)
    expect(registerEmailSchema.safeParse({ email: 'bukan-email' }).success).toBe(false)
  })
})

const dataSah = {
  username: 'budi.santoso',
  password: 'Password123!',
  confirmPassword: 'Password123!',
  acceptTerms: true,
}

describe('registerSchema & evaluatePasswordRules', () => {
  it('menolak password yang kurang syarat dan menyebutkan kekurangannya', () => {
    const result = registerSchema.safeParse({
      ...dataSah,
      password: 'passwordbiasa',
      confirmPassword: 'passwordbiasa',
    })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('Perlu huruf besar, angka, dan simbol')
    }
  })

  it('mengevaluasi seluruh 4 syarat kata sandi secara akurat', () => {
    expect(evaluatePasswordRules('Kuat123!').allPassed).toBe(true)
    const partial = evaluatePasswordRules('kuat123!')
    expect(partial.hasUpper).toBe(false)
    expect(partial.hasDigit).toBe(true)
    expect(partial.hasSymbol).toBe(true)
    expect(partial.minLength).toBe(true)
  })

  it('menolak konfirmasi kata sandi yang tidak cocok', () => {
    const result = registerSchema.safeParse({
      ...dataSah,
      confirmPassword: 'Password456!',
    })
    expect(result.success).toBe(false)
  })

  it('menerima data yang sah tanpa perlu nama lengkap', () => {
    const result = registerSchema.safeParse(dataSah)
    expect(result.success).toBe(true)
  })

  it('menolak username dengan spasi atau simbol bebas', () => {
    for (const username of ['budi santoso', 'budi!', 'bu']) {
      const result = registerSchema.safeParse({ ...dataSah, username })
      expect(result.success, `username ${username} seharusnya ditolak`).toBe(false)
    }
  })

  it('menolak pendaftaran tanpa persetujuan', () => {
    const result = registerSchema.safeParse({ ...dataSah, acceptTerms: false })
    expect(result.success).toBe(false)
  })
})
