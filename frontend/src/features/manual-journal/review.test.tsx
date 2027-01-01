import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JournalReview } from './JournalReview'
import { journalApi } from './api'
import { journalKey, reviewPollInterval, useJournalMutation } from './hooks'
import { wibDay } from './model'
import type { JournalReview as Review } from './types'

const today = wibDay(new Date().toISOString())
const ready: Review = {
  account_id: 'a1',
  date: today,
  revision: 'r1',
  status: 'ready',
  source: 'ai',
  text: 'Performa positif dengan win rate 62.5% dari 16 trade.',
  updated_at: new Date().toISOString(),
}

function mount(component: React.ReactNode = <JournalReview accountId="a1" />) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return {
    client,
    ...render(<QueryClientProvider client={client}>{component}</QueryClientProvider>),
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(journalApi, 'review').mockResolvedValue(ready)
})

afterEach(() => vi.useRealTimers())

describe('manual journal review', () => {
  it('polls outstanding work quickly and refreshes ready cache once a minute for WIB rollover', () => {
    expect(reviewPollInterval({ status: 'pending' })).toBe(5000)
    expect(reviewPollInterval({ status: 'running' })).toBe(5000)
    expect(reviewPollInterval({ status: 'ready' })).toBe(60000)
    expect(reviewPollInterval()).toBe(false)
  })

  it('renders a compact 1-line insight bar and refreshes across midnight WIB', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-26T16:59:30Z'))
    vi.mocked(journalApi.review)
      .mockResolvedValueOnce({ ...ready, date: '2026-11-26', text: 'Performa hari pertama stabil.' })
      .mockResolvedValue({
        ...ready,
        date: '2026-11-27',
        revision: 'next-day',
        text: 'Performa hari kedua meningkat.',
      })

    const view = mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(screen.getByText('Performa hari pertama stabil.')).toBeInTheDocument()
    expect(screen.queryByText('Aturan')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Atur' })).not.toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60001)
    })
    expect(journalApi.review).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Performa hari kedua meningkat.')).toBeInTheDocument()
    view.unmount()
  })

  it('shows descriptive AI tooltip and update timestamp without toggle controls', async () => {
    vi.mocked(journalApi.review).mockResolvedValue({
      ...ready,
      status: 'running',
      text: '',
      source: '',
    })
    const view = mount(<JournalReview accountId="a1" />)
    expect(await screen.findByText(/Menyiapkan ringkasan performa/)).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Ringkasan performa AI' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/tetap privat/i)
    fireEvent.keyDown(window, { key: 'Escape' })

    fireEvent.click(screen.getByRole('button', { name: 'Info pembaruan' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/WIB/)
    view.unmount()
  })

  it('invalidates cached review through the existing journal mutation key', async () => {
    function Mutation() {
      const mutation = useJournalMutation(async () => undefined)
      return <button onClick={() => mutation.mutate()}>Simpan jurnal</button>
    }
    const view = mount(<Mutation />)
    view.client.setQueryData([...journalKey, 'review', 'a1'], ready)
    fireEvent.click(screen.getByText('Simpan jurnal'))
    await waitFor(() =>
      expect(view.client.getQueryState([...journalKey, 'review', 'a1'])?.isInvalidated).toBe(true),
    )
  })
})
