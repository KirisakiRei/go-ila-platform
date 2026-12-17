import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '@/features/auth/AuthProvider'
import { authApi } from '@/lib/auth-api'
import { setPublicLang } from '@/lib/public-lang'
import LoginPage from '@/pages/LoginPage'
import { RegisterForm } from '@/features/auth/components/RegisterForm'

/** Provider minimal: router dan query client yang dibutuhkan form. */
function renderWithProviders(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: 0 }, queries: { retry: 0 } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AuthProvider>{ui}</AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('LoginPage', () => {
  afterEach(() => {
    window.localStorage.clear()
    setPublicLang('en')
    vi.restoreAllMocks()
  })

  it('menampilkan formulir masuk sesuai tata letak baru dalam EN default dan bisa toggle ke ID', async () => {
    const user = userEvent.setup()
    renderWithProviders(<LoginPage />)

    expect(screen.getByRole('heading', { name: 'Sign in to your account' })).toBeInTheDocument()
    expect(screen.getByLabelText('Username or Email')).toBeInTheDocument()
    const passwordInput = screen.getByLabelText('Password')
    expect(passwordInput).toHaveAttribute('type', 'password')
    const rememberBox = screen.getByRole('checkbox', { name: /Remember this device/i })
    expect(rememberBox).toBeChecked()
    expect(screen.getByRole('button', { name: /Sign in to Dashboard/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Telegram/i })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(passwordInput).toHaveAttribute('type', 'text')
    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(passwordInput).toHaveAttribute('type', 'password')

    // Toggle bahasa di header AuthLayout langsung mengubah seluruh label form ke ID.
    await user.click(screen.getByRole('button', { name: /Ubah bahasa ke Bahasa Indonesia/i }))
    expect(screen.getByRole('heading', { name: 'Masuk ke akun' })).toBeInTheDocument()
    expect(screen.getByLabelText('Username atau Email')).toBeInTheDocument()
  })

  it('mengirim remember_me sesuai centang Remember this device', async () => {
    const user = userEvent.setup()
    const loginSpy = vi.spyOn(authApi, 'login').mockResolvedValue({
      step: 'complete',
      expires_at: '2026-12-27T00:00:00Z',
      user: {
        id: 'u1',
        name: 'Ryan',
        username: 'ryan',
        email: 'ryan@example.com',
        phone: '',
        role: 'user',
        tier: 'plus',
        idle_warning: false,
        email_verified_at: null,
        created_at: '2026-11-01T00:00:00Z',
        updated_at: '2026-11-01T00:00:00Z',
      },
    })

    renderWithProviders(<LoginPage />)
    await user.type(screen.getByLabelText('Username or Email'), 'ryan@example.com')
    await user.type(screen.getByLabelText('Password'), 'password-aman-123')
    await user.click(screen.getByRole('checkbox', { name: /Remember this device/i }))
    await user.click(screen.getByRole('button', { name: /Sign in to Dashboard/i }))

    await waitFor(() => {
      expect(loginSpy).toHaveBeenCalledWith({
        identifier: 'ryan@example.com',
        password: 'password-aman-123',
        remember_me: false,
      })
    })
  })
})

describe('RegisterForm', () => {
  afterEach(() => {
    window.localStorage.clear()
    setPublicLang('en')
    vi.restoreAllMocks()
  })

  it('menjalankan alur 2 langkah: email -> OTP -> username & password dengan checklist', async () => {
    const user = userEvent.setup()
    const requestSpy = vi.spyOn(authApi, 'requestRegisterOTP').mockResolvedValue({
      email: 'budi@example.com',
      resend_after_seconds: 60,
      expires_in_seconds: 600,
    })
    const verifySpy = vi.spyOn(authApi, 'verifyRegisterOTP').mockResolvedValue({
      email: 'budi@example.com',
      signup_token: 'tok-signup-123',
      expires_at: '2026-12-27T00:00:00Z',
    })
    const registerSpy = vi.spyOn(authApi, 'register').mockResolvedValue({
      step: 'complete',
      expires_at: '2026-12-27T00:00:00Z',
      user: {
        id: 'u-new',
        name: 'budi_trader',
        username: 'budi_trader',
        email: 'budi@example.com',
        phone: '',
        role: 'user',
        tier: 'free',
        idle_warning: false,
        email_verified_at: '2026-12-15T14:00:00Z',
        created_at: '2026-12-15T14:00:00Z',
        updated_at: '2026-12-15T14:00:00Z',
      },
    })

    renderWithProviders(<RegisterForm />)

    // Step 1A: Email
    await user.type(screen.getByLabelText('Email'), 'budi@example.com')
    await user.click(screen.getByRole('button', { name: /Send Verification Code/i }))
    await waitFor(() => {
      expect(requestSpy).toHaveBeenCalledWith({ email: 'budi@example.com' })
    })

    // Step 1B: 6-digit OTP auto-verifies
    const firstDigit = await screen.findByLabelText('Digit 1 of 6')
    await user.type(firstDigit, '123456')
    await waitFor(() => {
      expect(verifySpy).toHaveBeenCalledWith('budi@example.com', '123456')
    })

    // Step 2: Username + Password checklist + Confirm
    const usernameInput = await screen.findByLabelText('Username')
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument()

    await user.type(usernameInput, 'budi_trader')
    await user.type(screen.getByLabelText('Password'), 'lemahaja')
    await user.type(screen.getByLabelText('Confirm password'), 'lemahaja')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: /Create Account/i }))

    expect(
      await screen.findByText(/Needs an uppercase letter, a number, and a symbol/i),
    ).toBeInTheDocument()
    expect(registerSpy).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('Password'))
    await user.clear(screen.getByLabelText('Confirm password'))
    await user.type(screen.getByLabelText('Password'), 'Kuat123!')
    await user.type(screen.getByLabelText('Confirm password'), 'Kuat123!')
    await user.click(screen.getByRole('button', { name: /Create Account/i }))

    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith({
        username: 'budi_trader',
        email: 'budi@example.com',
        password: 'Kuat123!',
        signup_token: 'tok-signup-123',
        accept_terms: true,
      })
    })
  })
})
