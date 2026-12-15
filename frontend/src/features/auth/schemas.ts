import { z } from 'zod'

/**
 * Skema validasi autentikasi mengikuti aturan backend agar pengguna mendapat
 * umpan balik sebelum permintaan dikirim.
 */

const identifierField = z
  .string()
  .trim()
  .min(3, 'Minimal 3 karakter')
  .max(150, 'Maksimal 150 karakter')
  .refine((value) => !value.includes(' ') || value.includes('@'), {
    message: 'Username tidak boleh memuat spasi',
  })

export const loginSchema = z.object({
  identifier: identifierField,
  password: z.string().min(1, 'Password wajib diisi'),
  rememberMe: z.boolean(),
})

/** Username unik dipakai sebagai identitas utama dan untuk masuk. */
const usernameField = z
  .string()
  .trim()
  .min(3, 'Username minimal 3 karakter')
  .max(32, 'Username maksimal 32 karakter')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Hanya huruf, angka, titik, garis bawah, dan strip')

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
export function evaluatePasswordRules(password: string): PasswordRuleStatus {
  const minLength = password.length >= 8 && password.length <= 72
  const hasUpper = /[A-Z]/.test(password)
  const hasDigit = /[0-9]/.test(password)
  const hasSymbol = /[^A-Za-z0-9\s]/.test(password)

  const missingLabels: string[] = []
  if (!minLength) missingLabels.push('minimal 8 karakter')
  if (!hasUpper) missingLabels.push('huruf besar')
  if (!hasDigit) missingLabels.push('angka')
  if (!hasSymbol) missingLabels.push('simbol')

  return {
    minLength,
    hasUpper,
    hasDigit,
    hasSymbol,
    allPassed: missingLabels.length === 0,
    missingLabels,
  }
}

export function formatPasswordRequirementError(missingLabels: string[]): string {
  if (missingLabels.length === 0) return ''
  if (missingLabels.length === 1) return `Perlu ${missingLabels[0]}`
  const head = missingLabels.slice(0, -1).join(', ')
  const tail = missingLabels[missingLabels.length - 1]
  return `Perlu ${head}, dan ${tail}`
}

export const registerEmailSchema = z.object({
  email: z.string().trim().min(1, 'Email wajib diisi').email('Format email tidak sah'),
})

export const registerSchema = z
  .object({
    username: usernameField,
    password: z
      .string()
      .max(72, 'Kata sandi maksimal 72 karakter')
      .superRefine((value, ctx) => {
        const status = evaluatePasswordRules(value)
        if (!status.allPassed) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: formatPasswordRequirementError(status.missingLabels),
          })
        }
      }),
    confirmPassword: z.string().min(1, 'Konfirmasi kata sandi wajib diisi'),
    acceptTerms: z.boolean().refine((value) => value, {
      message: 'Anda harus menyetujui syarat dan kebijakan',
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Konfirmasi kata sandi tidak cocok',
  })

export type LoginFormValues = z.infer<typeof loginSchema>
export type RegisterEmailFormValues = z.infer<typeof registerEmailSchema>
export type RegisterFormValues = z.infer<typeof registerSchema>

export const REGISTER_STEPS = ['Verifikasi Email', 'Buat Akun'] as const
export type RegisterStep = (typeof REGISTER_STEPS)[number]
