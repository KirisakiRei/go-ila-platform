import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let mockTourOpen = false

vi.mock('@/features/tour', () => ({
  useTour: () => ({
    isOpen: mockTourOpen,
    stepIndex: 0,
    totalSteps: 0,
    currentStep: null,
    startTour: vi.fn(),
    nextStep: vi.fn(),
    prevStep: vi.fn(),
    skipTour: vi.fn(),
  }),
}))

import { UpdateNotesProvider } from '@/features/releases/UpdateNotesProvider'
import { useUpdateNotes } from '@/features/releases/updateNotesContext'
import { LATEST_RELEASE, getSeenReleaseVersion, markReleaseSeen } from '@/features/releases/releases'

function TriggerHarness() {
  const { hasUnread, latestVersion, openNotes } = useUpdateNotes()
  return (
    <div>
      <span data-testid="unread-flag">{hasUnread ? 'unread' : 'read'}</span>
      <button type="button" onClick={openNotes}>
        Buka v{latestVersion}
      </button>
    </div>
  )
}

describe('UpdateNotesProvider & UpdateNotesModal', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    mockTourOpen = false
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('auto-opens once on /dashboard for onboarded users and remembers seen version', () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UpdateNotesProvider userId="user-1" onboardingDone>
          <TriggerHarness />
        </UpdateNotesProvider>
      </MemoryRouter>,
    )

    expect(screen.queryByText('Update Notes')).toBeNull()

    act(() => {
      vi.advanceTimersByTime(500)
    })

    expect(screen.getByText('Update Notes')).toBeTruthy()
    expect(screen.getByText('Dukungan MetaTrader 4 (MT4) — Pemasangan 1 Klik di ILA Desktop')).toBeTruthy()
    expect(screen.getByText('Notifikasi Trade di Header (Tersinkron Lintas Perangkat)')).toBeTruthy()
    expect(screen.getByText('Tab Manajemen Trade & Custom Target RR (1R–6R)')).toBeTruthy()
    expect(screen.getByText('Multi-Server Pair Search')).toBeTruthy()
    expect(screen.getByText('v2.4')).toBeTruthy()
    expect(getSeenReleaseVersion('user-1')).toBe(LATEST_RELEASE?.version)

    fireEvent.click(screen.getByRole('button', { name: 'Mengerti' }))
    expect(screen.queryByText('Update Notes')).toBeNull()
    unmount()

    // Re-mounting on /dashboard must not auto-open again for the same version
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UpdateNotesProvider userId="user-1" onboardingDone>
          <TriggerHarness />
        </UpdateNotesProvider>
      </MemoryRouter>,
    )

    act(() => {
      vi.advanceTimersByTime(600)
    })

    expect(screen.queryByText('Update Notes')).toBeNull()
    expect(screen.getByTestId('unread-flag').textContent).toBe('read')
  })

  it('does not auto-open outside /dashboard, before onboarding finishes, or while tour is open', () => {
    const first = render(
      <MemoryRouter initialEntries={['/sinyal']}>
        <UpdateNotesProvider userId="user-2" onboardingDone>
          <TriggerHarness />
        </UpdateNotesProvider>
      </MemoryRouter>,
    )
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(screen.queryByText('Update Notes')).toBeNull()
    first.unmount()

    const second = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UpdateNotesProvider userId="user-2" onboardingDone={false}>
          <TriggerHarness />
        </UpdateNotesProvider>
      </MemoryRouter>,
    )
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(screen.queryByText('Update Notes')).toBeNull()
    second.unmount()

    mockTourOpen = true
    const third = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UpdateNotesProvider userId="user-2" onboardingDone>
          <TriggerHarness />
        </UpdateNotesProvider>
      </MemoryRouter>,
    )
    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(screen.queryByText('Update Notes')).toBeNull()
    third.unmount()
  })

  it('opens manually from trigger and marks version as read', () => {
    markReleaseSeen('2.6', 'user-3')

    render(
      <MemoryRouter initialEntries={['/pengaturan']}>
        <UpdateNotesProvider userId="user-3" onboardingDone>
          <TriggerHarness />
        </UpdateNotesProvider>
      </MemoryRouter>,
    )

    expect(screen.getByTestId('unread-flag').textContent).toBe('unread')
    fireEvent.click(screen.getByRole('button', { name: /Buka v2\.7/i }))

    expect(screen.getByText('Update Notes')).toBeTruthy()
    expect(screen.getByTestId('unread-flag').textContent).toBe('read')
    expect(screen.getByRole('link', { name: /Hubungkan Akun/i })).toHaveAttribute('href', '/akun')
  })
})
