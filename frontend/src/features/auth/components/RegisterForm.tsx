import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowRight, Check, CheckCircle2, Eye, EyeOff, Mail } from 'lucide-react'
import { Alert, Button, Input, Label } from '@/components/ui'
import { TurnstileWidget } from '@/components/security/TurnstileWidget'
import { type PublicLang, usePublicLang } from '@/lib/public-lang'
import { publicContentApi } from '@/lib/system-api'
import { cn } from '@/lib/utils'
import {
  resolveSafeNextPath,
  useRequestRegisterOTP,
  useSignUp,
  useVerifyRegisterOTP,
} from '../hooks/use-auth'
import {
  createRegisterEmailSchema,
  createRegisterSchema,
  describeAuthError,
  evaluatePasswordRules,
  getRegisterSteps,
  type RegisterFormValues,
} from '../schemas'

const AUTH_INPUT_CLASS =
  'h-11 rounded-lg border-zinc-200 bg-zinc-50/80 px-3.5 text-base sm:text-sm placeholder:text-muted-foreground/60 dark:border-white/[0.1] dark:bg-[#141417]'

const AUTH_PRIMARY_BUTTON_CLASS =
  'press h-11 w-full rounded-lg bg-[#09090b] text-sm font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-[#09090b] dark:hover:bg-zinc-200'

const OTP_LENGTH = 6

/**
 * RegisterForm menggunakan alur pendaftaran 2 langkah:
 * 1. Verifikasi Email via kode OTP 6 digit
 * 2. Buat Akun (username unik, kata sandi + konfirmasi dengan checklist syarat)
 */
export function RegisterForm({
  inviteCode,
  nextPath,
}: {
  inviteCode?: string
  nextPath?: string
} = {}) {
  const [lang] = usePublicLang()
  const isEN = lang === 'en'
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const requestOTP = useRequestRegisterOTP()
  const verifyOTP = useVerifyRegisterOTP()
  const signUp = useSignUp()

  const { data: publicStatus } = useQuery({
    queryKey: ['public', 'status'],
    queryFn: publicContentApi.status,
    staleTime: 60_000,
  })
  const turnstileSiteKey = publicStatus?.turnstile_site_key?.trim() || ''

  // Tahap tampilan: email -> otp (masih langkah 1) -> account (langkah 2)
  const [phase, setPhase] = useState<'email' | 'otp' | 'account'>('email')
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState('')
  const [otpDigits, setOtpDigits] = useState<string[]>(() => Array(OTP_LENGTH).fill(''))
  const [resendCooldown, setResendCooldown] = useState(0)
  const [signupToken, setSignupToken] = useState('')
  const [formError, setFormError] = useState('')
  const [otpNotice, setOtpNotice] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetKey, setTurnstileResetKey] = useState(0)

  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([])

  const resolver = useMemo(() => zodResolver(createRegisterSchema(lang)), [lang])
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver,
    mode: 'onTouched',
    defaultValues: {
      username: '',
      password: '',
      confirmPassword: '',
      acceptTerms: false,
    },
  })

  const passwordValue = useWatch({ control, name: 'password' }) ?? ''
  const passwordRules = evaluatePasswordRules(passwordValue, lang)

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [resendCooldown])

  useEffect(() => {
    if (phase === 'otp') {
      window.setTimeout(() => otpInputRefs.current[0]?.focus(), 30)
    }
  }, [phase])

  const stepIndex = phase === 'account' ? 1 : 0
  const otpCode = otpDigits.join('')

  function submitEmailStep(event: FormEvent) {
    event.preventDefault()
    setFormError('')
    setOtpNotice('')

    const parsed = createRegisterEmailSchema(lang).safeParse({ email })
    if (!parsed.success) {
      setEmailError(
        parsed.error.issues[0]?.message ||
          (isEN ? 'Invalid email format' : 'Format email tidak sah'),
      )
      return
    }
    setEmailError('')

    if (turnstileSiteKey && !turnstileToken) {
      setFormError(
        isEN
          ? 'Please complete the security verification first.'
          : 'Selesaikan verifikasi keamanan terlebih dahulu.',
      )
      return
    }

    const normalizedEmail = parsed.data.email.toLowerCase()
    requestOTP.mutate(
      {
        email: normalizedEmail,
        ...(inviteCode ? { invite_code: inviteCode } : {}),
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
      },
      {
        onSuccess: (res) => {
          setEmail(res.email || normalizedEmail)
          setOtpDigits(Array(OTP_LENGTH).fill(''))
          setResendCooldown(res.resend_after_seconds || 60)
          setPhase('otp')
          if (turnstileSiteKey) {
            setTurnstileResetKey((n) => n + 1)
            setTurnstileToken('')
          }
        },
        onError: (error) => {
          setFormError(describeAuthError(error, lang))
          if (turnstileSiteKey) {
            setTurnstileResetKey((n) => n + 1)
            setTurnstileToken('')
          }
        },
      },
    )
  }

  function handleResendOTP() {
    if (resendCooldown > 0 || requestOTP.isPending) return
    setFormError('')
    setOtpNotice('')
    if (turnstileSiteKey && !turnstileToken) {
      setFormError(
        isEN
          ? 'Please complete the security verification to resend the code.'
          : 'Selesaikan verifikasi keamanan untuk mengirim ulang kode.',
      )
      return
    }
    requestOTP.mutate(
      {
        email,
        ...(inviteCode ? { invite_code: inviteCode } : {}),
        ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
      },
      {
        onSuccess: (res) => {
          setOtpDigits(Array(OTP_LENGTH).fill(''))
          setResendCooldown(res.resend_after_seconds || 60)
          setOtpNotice(
            isEN
              ? 'A new verification code has been sent to your email.'
              : 'Kode OTP baru telah dikirim ke email Anda.',
          )
          otpInputRefs.current[0]?.focus()
          if (turnstileSiteKey) {
            setTurnstileResetKey((n) => n + 1)
            setTurnstileToken('')
          }
        },
        onError: (error) => {
          setFormError(describeAuthError(error, lang))
          if (turnstileSiteKey) {
            setTurnstileResetKey((n) => n + 1)
            setTurnstileToken('')
          }
        },
      },
    )
  }

  function triggerVerifyOTP(codeToVerify: string) {
    if (codeToVerify.length !== OTP_LENGTH || verifyOTP.isPending) return
    setFormError('')
    setOtpNotice('')
    verifyOTP.mutate(
      { email, code: codeToVerify },
      {
        onSuccess: (res) => {
          setSignupToken(res.signup_token)
          setPhase('account')
        },
        onError: (error) => {
          setFormError(describeAuthError(error, lang))
          setOtpDigits(Array(OTP_LENGTH).fill(''))
          window.setTimeout(() => otpInputRefs.current[0]?.focus(), 20)
        },
      },
    )
  }

  function handleOtpChange(index: number, raw: string) {
    const cleaned = raw.replace(/\D/g, '')
    setFormError('')
    setOtpNotice('')

    if (cleaned.length > 1) {
      const next = [...otpDigits]
      for (let i = 0; i < cleaned.length && index + i < OTP_LENGTH; i++) {
        next[index + i] = cleaned[i] ?? ''
      }
      setOtpDigits(next)
      const focusIdx = Math.min(index + cleaned.length, OTP_LENGTH - 1)
      otpInputRefs.current[focusIdx]?.focus()
      const joined = next.join('')
      if (joined.length === OTP_LENGTH) {
        triggerVerifyOTP(joined)
      }
      return
    }

    const next = [...otpDigits]
    next[index] = cleaned
    setOtpDigits(next)

    if (cleaned && index < OTP_LENGTH - 1) {
      otpInputRefs.current[index + 1]?.focus()
    }
    const joined = next.join('')
    if (cleaned && joined.length === OTP_LENGTH) {
      triggerVerifyOTP(joined)
    }
  }

  function handleOtpKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace') {
      if (otpDigits[index]) {
        const next = [...otpDigits]
        next[index] = ''
        setOtpDigits(next)
      } else if (index > 0) {
        const next = [...otpDigits]
        next[index - 1] = ''
        setOtpDigits(next)
        otpInputRefs.current[index - 1]?.focus()
      }
      event.preventDefault()
    } else if (event.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus()
    } else if (event.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      otpInputRefs.current[index + 1]?.focus()
    }
  }

  function handleOtpPaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH)
    if (!pasted) return
    const next = Array(OTP_LENGTH)
      .fill('')
      .map((_, i) => pasted[i] ?? '')
    setOtpDigits(next)
    setFormError('')
    const focusIdx = Math.min(pasted.length, OTP_LENGTH - 1)
    otpInputRefs.current[focusIdx]?.focus()
    if (pasted.length === OTP_LENGTH) {
      triggerVerifyOTP(pasted)
    }
  }

  const onSubmitAccount = handleSubmit((values) => {
    setFormError('')
    signUp.mutate(
      {
        username: values.username.trim().toLowerCase(),
        email,
        password: values.password,
        signup_token: signupToken,
        accept_terms: values.acceptTerms,
        ...(inviteCode ? { invite_code: inviteCode } : {}),
      },
      {
        onSuccess: (result) => {
          const target = resolveSafeNextPath(nextPath ?? params.get('next'))
          if (result?.user) {
            navigate(target, { replace: true })
          } else {
            navigate(nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : '/login', {
              replace: true,
            })
          }
        },
        onError: (error) => {
          setFormError(describeAuthError(error, lang))
        },
      },
    )
  })

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className="text-[24px] font-bold leading-tight tracking-tight text-foreground sm:text-[28px]">
          {isEN ? 'Create account' : 'Buat akun'}
        </h1>
        <p className="text-[13px] leading-relaxed text-muted-foreground sm:text-[13.5px]">
          {phase === 'email' &&
            (isEN
              ? 'Enter your email address to receive a verification code.'
              : 'Masukkan email untuk menerima kode verifikasi.')}
          {phase === 'otp' &&
            (isEN
              ? 'Enter the 6-digit verification code sent to your email.'
              : 'Masukkan 6 digit kode verifikasi yang dikirim ke email Anda.')}
          {phase === 'account' &&
            (isEN
              ? 'Choose a unique username and strong password for your account.'
              : 'Pilih username unik dan kata sandi untuk akun Anda.')}
        </p>
      </header>

      <StepIndicator steps={getRegisterSteps(lang)} current={stepIndex} lang={lang} />

      {phase === 'email' && (
        <form className="flex flex-col gap-4" onSubmit={submitEmailStep} noValidate>
          <Field
            id="email"
            label="Email"
            error={emailError}
            input={
              <Input
                id="email"
                type="email"
                autoComplete="email"
                autoFocus
                placeholder={isEN ? 'you@email.com' : 'nama@email.com'}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  if (emailError) setEmailError('')
                  if (formError) setFormError('')
                }}
                hasError={Boolean(emailError)}
                className={AUTH_INPUT_CLASS}
              />
            }
          />

          {turnstileSiteKey && (
            <TurnstileWidget
              siteKey={turnstileSiteKey}
              resetKey={turnstileResetKey}
              onToken={setTurnstileToken}
            />
          )}

          {formError && <Alert variant="destructive">{formError}</Alert>}

          <Button
            type="submit"
            className={AUTH_PRIMARY_BUTTON_CLASS}
            isLoading={requestOTP.isPending}
          >
            <span>{isEN ? 'Send Verification Code' : 'Kirim Kode OTP'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </form>
      )}

      {phase === 'otp' && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            triggerVerifyOTP(otpCode)
          }}
          noValidate
        >
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-secondary/35 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate text-[13px] font-medium text-foreground">{email}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPhase('email')
                setFormError('')
                setOtpNotice('')
                setOtpDigits(Array(OTP_LENGTH).fill(''))
              }}
              className="shrink-0 text-xs font-medium text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
            >
              {isEN ? 'Change' : 'Ganti'}
            </button>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="otp-0" className="text-[13px] font-medium text-foreground">
              {isEN ? '6-digit verification code' : 'Kode verifikasi 6 digit'}
            </Label>
            <div
              role="group"
              aria-label={isEN ? '6-digit OTP code' : 'Kode OTP 6 digit'}
              className="grid grid-cols-6 gap-2"
            >
              {otpDigits.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    otpInputRefs.current[index] = el
                  }}
                  id={`otp-${index}`}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  maxLength={OTP_LENGTH}
                  aria-label={
                    isEN
                      ? `Digit ${index + 1} of ${OTP_LENGTH}`
                      : `Digit ${index + 1} dari ${OTP_LENGTH}`
                  }
                  value={digit}
                  onChange={(event) => handleOtpChange(index, event.target.value)}
                  onKeyDown={(event) => handleOtpKeyDown(index, event)}
                  onPaste={handleOtpPaste}
                  disabled={verifyOTP.isPending}
                  className={cn(
                    'h-12 w-full rounded-lg border bg-zinc-50/80 text-center font-mono text-lg font-semibold tabular-nums text-foreground outline-none transition-[border-color,box-shadow] focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-ring/40 dark:bg-[#141417]',
                    formError
                      ? 'border-destructive'
                      : digit
                        ? 'border-foreground/50'
                        : 'border-zinc-200 dark:border-white/[0.12]',
                  )}
                />
              ))}
            </div>
            <p className="text-[11.5px] text-muted-foreground">
              {isEN
                ? 'Valid for 10 minutes. Check your Spam folder if you do not see it.'
                : 'Berlaku 10 menit. Periksa folder Spam bila belum masuk.'}
            </p>
          </div>

          {otpNotice && <Alert variant="success">{otpNotice}</Alert>}
          {formError && <Alert variant="destructive">{formError}</Alert>}

          {turnstileSiteKey && resendCooldown === 0 && (
            <TurnstileWidget
              siteKey={turnstileSiteKey}
              resetKey={turnstileResetKey}
              onToken={setTurnstileToken}
            />
          )}

          <Button
            type="submit"
            className={AUTH_PRIMARY_BUTTON_CLASS}
            isLoading={verifyOTP.isPending}
            disabled={otpCode.length !== OTP_LENGTH}
          >
            <span>{isEN ? 'Verify' : 'Verifikasi'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{isEN ? "Didn't receive a code?" : 'Belum menerima kode?'}</span>
            {resendCooldown > 0 ? (
              <span className="font-mono tabular-nums">
                {isEN ? `Resend (${resendCooldown}s)` : `Kirim ulang (${resendCooldown} dtk)`}
              </span>
            ) : (
              <button
                type="button"
                disabled={requestOTP.isPending}
                onClick={handleResendOTP}
                className="font-medium text-foreground underline underline-offset-4 transition-opacity hover:opacity-80 disabled:opacity-50"
              >
                {requestOTP.isPending
                  ? isEN
                    ? 'Sending...'
                    : 'Mengirim...'
                  : isEN
                    ? 'Resend code'
                    : 'Kirim ulang kode'}
              </button>
            )}
          </div>
        </form>
      )}

      {phase === 'account' && (
        <form className="flex flex-col gap-4" onSubmit={onSubmitAccount} noValidate>
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.07] px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <span className="truncate text-[13px] font-medium text-foreground">{email}</span>
            </div>
            <span className="shrink-0 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              {isEN ? 'Verified' : 'Terverifikasi'}
            </span>
          </div>

          <Field
            id="username"
            label="Username"
            hint={
              isEN
                ? 'Lowercase letters, numbers, dots, underscores, or hyphens (3–32 characters)'
                : 'Huruf kecil, angka, titik, garis bawah, atau strip (3–32 karakter)'
            }
            error={errors.username?.message}
            input={
              <Input
                id="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                placeholder="alex_trader"
                hasError={Boolean(errors.username)}
                className={AUTH_INPUT_CLASS}
                {...register('username')}
              />
            }
          />

          <div className="flex flex-col gap-2">
            <Field
              id="password"
              label={isEN ? 'Password' : 'Kata sandi'}
              error={errors.password?.message}
              input={
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder={isEN ? 'Create a strong password' : 'Buat kata sandi kuat'}
                    hasError={Boolean(errors.password)}
                    className={cn(AUTH_INPUT_CLASS, 'pr-10')}
                    {...register('password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? isEN
                          ? 'Hide password'
                          : 'Sembunyikan kata sandi'
                        : isEN
                          ? 'Show password'
                          : 'Tampilkan kata sandi'
                    }
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              }
            />

            <PasswordChecklist
              minLength={passwordRules.minLength}
              hasUpper={passwordRules.hasUpper}
              hasDigit={passwordRules.hasDigit}
              hasSymbol={passwordRules.hasSymbol}
              lang={lang}
            />
          </div>

          <Field
            id="confirmPassword"
            label={isEN ? 'Confirm password' : 'Konfirmasi kata sandi'}
            error={errors.confirmPassword?.message}
            input={
              <div className="relative">
                <Input
                  id="confirmPassword"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={isEN ? 'Re-enter password' : 'Ulangi kata sandi'}
                  hasError={Boolean(errors.confirmPassword)}
                  className={cn(AUTH_INPUT_CLASS, 'pr-10')}
                  {...register('confirmPassword')}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={
                    showConfirmPassword
                      ? isEN
                        ? 'Hide password confirmation'
                        : 'Sembunyikan konfirmasi kata sandi'
                      : isEN
                        ? 'Show password confirmation'
                        : 'Tampilkan konfirmasi kata sandi'
                  }
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            }
          />

          <div className="flex flex-col gap-1">
            <label className="flex items-start gap-2 text-[12.5px] leading-snug text-muted-foreground">
              <input
                type="checkbox"
                className="mt-0.5 rounded border-input accent-foreground"
                {...register('acceptTerms')}
              />
              {isEN ? (
                <span>
                  I agree to the{' '}
                  <Link to="/legal/tos" className="text-foreground underline underline-offset-2">
                    Terms of Service
                  </Link>
                  ,{' '}
                  <Link to="/legal/privacy" className="text-foreground underline underline-offset-2">
                    Privacy Policy
                  </Link>
                  , and{' '}
                  <Link
                    to="/legal/fair_use"
                    className="text-foreground underline underline-offset-2"
                  >
                    Fair Use Policy
                  </Link>
                  .
                </span>
              ) : (
                <span>
                  Saya menyetujui{' '}
                  <Link to="/legal/tos" className="text-foreground underline underline-offset-2">
                    Syarat Layanan
                  </Link>
                  ,{' '}
                  <Link to="/legal/privacy" className="text-foreground underline underline-offset-2">
                    Kebijakan Privasi
                  </Link>
                  , dan{' '}
                  <Link
                    to="/legal/fair_use"
                    className="text-foreground underline underline-offset-2"
                  >
                    Kebijakan Penggunaan Wajar
                  </Link>
                  .
                </span>
              )}
            </label>
            {errors.acceptTerms && (
              <p className="text-xs text-destructive">{errors.acceptTerms.message}</p>
            )}
          </div>

          {formError && <Alert variant="destructive">{formError}</Alert>}

          <Button
            type="submit"
            className={AUTH_PRIMARY_BUTTON_CLASS}
            isLoading={signUp.isPending}
          >
            <span>{isEN ? 'Create Account' : 'Buat Akun'}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </form>
      )}
    </div>
  )
}

function StepIndicator({
  steps,
  current,
  lang,
}: {
  steps: readonly string[]
  current: number
  lang: PublicLang
}) {
  return (
    <ol
      className="grid grid-cols-2 gap-2"
      aria-label={lang === 'en' ? 'Registration steps' : 'Langkah pendaftaran'}
    >
      {steps.map((label, index) => {
        const done = index < current
        const active = index === current
        return (
          <li key={label} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-[11.5px]">
              <span
                className={cn(
                  'flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums transition-colors',
                  done
                    ? 'bg-emerald-600 text-white dark:bg-emerald-500'
                    : active
                      ? 'bg-foreground text-background'
                      : 'border border-border bg-secondary text-muted-foreground',
                )}
              >
                {done ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : index + 1}
              </span>
              <span
                className={cn(
                  'truncate font-medium',
                  active || done ? 'text-foreground' : 'text-muted-foreground',
                )}
              >
                {label}
              </span>
            </div>
            <span
              className={cn(
                'h-1 w-full rounded-full transition-colors',
                done
                  ? 'bg-emerald-600 dark:bg-emerald-500'
                  : active
                    ? 'bg-foreground'
                    : 'bg-border',
              )}
            />
          </li>
        )
      })}
    </ol>
  )
}

function PasswordChecklist({
  minLength,
  hasUpper,
  hasDigit,
  hasSymbol,
  lang,
}: {
  minLength: boolean
  hasUpper: boolean
  hasDigit: boolean
  hasSymbol: boolean
  lang: PublicLang
}) {
  const isEN = lang === 'en'
  const items = [
    { key: 'len', label: isEN ? 'Min. 8 characters' : 'Min. 8 karakter', met: minLength },
    { key: 'upper', label: isEN ? 'Uppercase (A–Z)' : 'Huruf besar (A–Z)', met: hasUpper },
    { key: 'digit', label: isEN ? 'Number (0–9)' : 'Angka (0–9)', met: hasDigit },
    { key: 'symbol', label: isEN ? 'Symbol (!@#$)' : 'Simbol (!@#$)', met: hasSymbol },
  ]

  return (
    <ul
      aria-label={isEN ? 'Password requirements' : 'Syarat kata sandi'}
      className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg border border-border/80 bg-secondary/25 px-3 py-2.5"
    >
      {items.map((item) => (
        <li
          key={item.key}
          data-met={item.met}
          className={cn(
            'flex items-center gap-1.5 text-[11.5px] transition-colors duration-150',
            item.met ? 'font-medium text-foreground' : 'text-muted-foreground',
          )}
        >
          <span
            className={cn(
              'flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150',
              item.met
                ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500'
                : 'border-muted-foreground/40 bg-transparent',
            )}
          >
            {item.met && <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />}
          </span>
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  )
}

function Field({
  id,
  label,
  hint,
  error,
  input,
}: {
  id: string
  label: string
  hint?: string
  error?: string
  input: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-[13px] font-medium text-foreground">
        {label}
      </Label>
      {input}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11.5px] text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}
