import { z } from 'zod'
import { ApiError } from '@/lib/api-error'
import type { PublicLang } from '@/lib/public-lang'

/**
 * Skema validasi autentikasi mengikuti aturan backend agar pengguna mendapat
 * umpan balik sebelum permintaan dikirim.
 */

function createIdentifierField(lang: PublicLang) {
  const isEN = lang === 'en'
  return z
    .string()
    .trim()
    .min(3, isEN ? 'Minimum 3 characters' : 'Minimal 3 karakter')
    .max(150, isEN ? 'Maximum 150 characters' : 'Maksimal 150 karakter')
    .refine((value) => !value.includes(' ') || value.includes('@'), {
      message: isEN ? 'Username cannot contain spaces' : 'Username tidak boleh memuat spasi',
    })
}

export function createLoginSchema(lang: PublicLang) {
  const isEN = lang === 'en'
  return z.object({
    identifier: createIdentifierField(lang),
    password: z.string().min(1, isEN ? 'Password is required' : 'Password wajib diisi'),
    rememberMe: z.boolean(),
  })
}

export const loginSchema = createLoginSchema('id')

/** Username unik dipakai sebagai identitas utama dan untuk masuk. */
function createUsernameField(lang: PublicLang) {
  const isEN = lang === 'en'
  return z
    .string()
    .trim()
    .min(3, isEN ? 'Username must be at least 3 characters' : 'Username minimal 3 karakter')
    .max(32, isEN ? 'Username must be at most 32 characters' : 'Username maksimal 32 karakter')
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      isEN
        ? 'Letters, numbers, dots, underscores, and hyphens only'
        : 'Hanya huruf, angka, titik, garis bawah, dan strip',
    )
}

export type PasswordRuleStatus = {
  minLength: boolean
  hasUpper: boolean
  hasDigit: boolean
  hasSymbol: boolean
  allPassed: boolean
  missingLabels: string[]
}

/**
 * evaluatePasswordRules mengevaluasi syarat kata sandi pendaftaran baru:
 * minimal 8 karakter, huruf besar, angka, dan simbol.
 * Aturan ini hanya untuk akun baru; login akun lama tidak terpengaruh.
 */
export function evaluatePasswordRules(
  password: string,
  lang: PublicLang = 'id',
): PasswordRuleStatus {
  const isEN = lang === 'en'
  const minLength = password.length >= 8 && password.length <= 72
  const hasUpper = /[A-Z]/.test(password)
  const hasDigit = /[0-9]/.test(password)
  const hasSymbol = /[^A-Za-z0-9\s]/.test(password)

  const missingLabels: string[] = []
  if (!minLength) missingLabels.push(isEN ? 'at least 8 characters' : 'minimal 8 karakter')
  if (!hasUpper) missingLabels.push(isEN ? 'an uppercase letter' : 'huruf besar')
  if (!hasDigit) missingLabels.push(isEN ? 'a number' : 'angka')
  if (!hasSymbol) missingLabels.push(isEN ? 'a symbol' : 'simbol')

  return {
    minLength,
    hasUpper,
    hasDigit,
    hasSymbol,
    allPassed: missingLabels.length === 0,
    missingLabels,
  }
}

export function formatPasswordRequirementError(
  missingLabels: string[],
  lang: PublicLang = 'id',
): string {
  if (missingLabels.length === 0) return ''
  const isEN = lang === 'en'
  if (missingLabels.length === 1) {
    return isEN ? `Needs ${missingLabels[0]}` : `Perlu ${missingLabels[0]}`
  }
  const head = missingLabels.slice(0, -1).join(', ')
  const tail = missingLabels[missingLabels.length - 1]
  return isEN ? `Needs ${head}, and ${tail}` : `Perlu ${head}, dan ${tail}`
}

export function createRegisterEmailSchema(lang: PublicLang) {
  const isEN = lang === 'en'
  return z.object({
    email: z
      .string()
      .trim()
      .min(1, isEN ? 'Email is required' : 'Email wajib diisi')
      .email(isEN ? 'Invalid email format' : 'Format email tidak sah'),
  })
}

export const registerEmailSchema = createRegisterEmailSchema('id')

export function createRegisterSchema(lang: PublicLang) {
  const isEN = lang === 'en'
  return z
    .object({
      username: createUsernameField(lang),
      password: z
        .string()
        .max(72, isEN ? 'Password must be at most 72 characters' : 'Kata sandi maksimal 72 karakter')
        .superRefine((value, ctx) => {
          const status = evaluatePasswordRules(value, lang)
          if (!status.allPassed) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: formatPasswordRequirementError(status.missingLabels, lang),
            })
          }
        }),
      confirmPassword: z
        .string()
        .min(1, isEN ? 'Please confirm your password' : 'Konfirmasi kata sandi wajib diisi'),
      acceptTerms: z.boolean().refine((value) => value, {
        message: isEN
          ? 'You must agree to the terms and policies'
          : 'Anda harus menyetujui syarat dan kebijakan',
      }),
    })
    .refine((data) => data.password === data.confirmPassword, {
      path: ['confirmPassword'],
      message: isEN ? 'Passwords do not match' : 'Konfirmasi kata sandi tidak cocok',
    })
}

export const registerSchema = createRegisterSchema('id')

export type LoginFormValues = z.infer<typeof loginSchema>
export type RegisterEmailFormValues = z.infer<typeof registerEmailSchema>
export type RegisterFormValues = z.infer<typeof registerSchema>

export const REGISTER_STEPS = ['Verifikasi Email', 'Buat Akun'] as const
export const REGISTER_STEPS_EN = ['Verify Email', 'Create Account'] as const
export type RegisterStep = (typeof REGISTER_STEPS)[number]

export function getRegisterSteps(lang: PublicLang): readonly [string, string] {
  return lang === 'en' ? REGISTER_STEPS_EN : REGISTER_STEPS
}

/**
 * describeAuthError menerjemahkan error API autentikasi ke pesan yang ramah
 * pengguna sesuai bahasa aktif (EN / ID).
 */
export function describeAuthError(error: unknown, lang: PublicLang): string {
  const isEN = lang === 'en'

  if (error instanceof ApiError) {
    if (error.isNetworkProblem) {
      return isEN
        ? 'Unable to reach the server. Please try again shortly.'
        : 'Server tidak dapat dihubungi. Coba beberapa saat lagi.'
    }

    if (!isEN) return error.message

    const raw = error.message || ''
    const lower = raw.toLowerCase()

    if (lower.includes('email ini sudah terdaftar')) {
      return 'This email is already registered. Please sign in to your account.'
    }
    if (lower.includes('username sudah digunakan') || lower.includes('nama pengguna sudah dipakai')) {
      return 'That username is already taken. Please choose another.'
    }
    if (lower.includes('email sementara')) {
      return 'Please use an active personal email address rather than a disposable email service.'
    }
    if (lower.includes('format email tidak sah')) {
      return 'Invalid email format.'
    }
    if (lower.includes('kode otp harus terdiri dari 6 digit')) {
      return 'Verification code must be 6 digits.'
    }
    if (lower.includes('kode otp salah')) {
      return 'Incorrect verification code. Please check the 6-digit code in your email.'
    }
    if (lower.includes('kode otp sudah kedaluwarsa')) {
      return 'Verification code has expired. Please request a new code.'
    }
    if (lower.includes('kode otp tidak valid atau sudah kedaluwarsa')) {
      return 'Verification code is invalid or has expired.'
    }
    if (lower.includes('terlalu banyak percobaan kode salah')) {
      return 'Too many failed code attempts. Please request a new verification code.'
    }
    if (lower.includes('terlalu banyak permintaan kode otp')) {
      return 'Too many verification code requests for this email. Please try again later.'
    }
    if (lower.includes('verifikasi otp email diperlukan')) {
      return 'Email OTP verification is required before creating an account.'
    }
    if (lower.includes('sesi verifikasi email sudah kedaluwarsa')) {
      return 'Email verification session expired. Please verify your email again.'
    }
    if (lower.includes('pendaftaran hanya lewat undangan')) {
      return 'Registration is invite-only. Please contact an administrator for access.'
    }
    if (lower.includes('terlalu banyak percobaan kode undangan')) {
      return 'Too many failed invite code attempts. Please try again in a few minutes.'
    }
    if (lower.includes('terlalu banyak pendaftaran')) {
      return 'Too many registrations from this network. Please try again later.'
    }
    if (lower.includes('tautan') && (lower.includes('kedaluwarsa') || lower.includes('tidak sah') || lower.includes('tidak berlaku'))) {
      return 'This link is invalid or has expired.'
    }
    if (lower.includes('turnstile') || lower.includes('verifikasi keamanan') || lower.includes('verifikasi manusia')) {
      return 'Security verification failed. Please complete the check and try again.'
    }
    if (error.status === 401 || error.code === 'UNAUTHORIZED') {
      return 'Invalid credentials or verification code.'
    }
    if (error.status === 403 || error.code === 'FORBIDDEN') {
      return 'Access denied. Your account may be inactive or restricted.'
    }
    if (error.status === 409 || error.code === 'ALREADY_EXISTS') {
      return 'An account with these details already exists.'
    }
    if (error.status === 429 || error.code === 'TOO_MANY_REQUESTS') {
      return 'Too many attempts. Please wait a moment and try again.'
    }

    return raw
  }

  return isEN ? 'An unexpected error occurred.' : 'Terjadi kesalahan tak terduga.'
}
