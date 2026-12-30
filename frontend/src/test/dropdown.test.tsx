import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dropdown } from '@/components/ui/dropdown'
import { Select } from '@/components/ui/select'

describe('Dropdown & Select global', () => {
  it('memilih opsi lewat klik & keyboard, mengabaikan opsi disabled, dan tidak merender ikon ceklis', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <Dropdown
        ariaLabel="Akun broker"
        value="a1"
        onChange={onChange}
        options={[
          { value: 'a1', label: 'Exness MT5 Pro', description: 'MT5 · $10.000', badge: 'AUTO' },
          { value: 'a2', label: 'ICMarkets cTrader', badge: 'MANUAL', disabled: true },
          { value: 'a3', label: 'Binance Futures', badge: 'AUTO' },
        ]}
      />,
    )

    const trigger = screen.getByRole('combobox', { name: 'Akun broker' })
    expect(trigger).toHaveTextContent('Exness MT5 Pro')

    await user.click(trigger)
    const selectedOpt = screen.getByRole('option', { name: /Exness MT5 Pro/ })
    expect(selectedOpt).toHaveAttribute('aria-selected', 'true')
    expect(selectedOpt.querySelector('svg')).toBeNull()

    // Opsi disabled tidak memicu onChange
    await user.click(screen.getByRole('option', { name: /ICMarkets cTrader/ }))
    expect(onChange).not.toHaveBeenCalled()

    // Navigasi keyboard melewati opsi disabled ke Binance Futures
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith('a3')
  })

  it('Select memparsing children <option> termasuk fragment dan meneruskan event change', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <Select aria-label="Status posisi" value="open" onChange={(e) => onChange(e.target.value)}>
        <option value="">Semua status</option>
        <>
          <option value="open">Open</option>
          <option value="closed">Closed</option>
        </>
      </Select>,
    )

    const trigger = screen.getByRole('combobox', { name: 'Status posisi' })
    expect(trigger).toHaveAttribute('data-value', 'open')
    expect(trigger).toHaveTextContent('Open')

    await user.click(trigger)
    await user.click(screen.getByRole('option', { name: 'Closed' }))
    expect(onChange).toHaveBeenCalledWith('closed')
  })
})
