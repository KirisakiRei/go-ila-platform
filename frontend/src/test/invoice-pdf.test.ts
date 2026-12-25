import { describe, expect, it } from 'vitest'
import {
  buildInvoicePdfBytes,
  downloadReceiptPdf,
  formatReceiptNumber,
  type InvoiceDocumentData,
} from '@/lib/invoice-pdf'

function decodeLatin1(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]!)
  }
  return out
}

const PREREG_FREE_INVOICE: InvoiceDocumentData = {
  number: 'ILA-20261225-B8FE58',
  plan_code: 'plus',
  billing_action: 'new',
  rail: 'fiat',
  payable_currency: 'USD',
  amount_usd_cents: 500,
  discount_usd_cents: 500,
  total_usd_cents: 0,
  total_idr: 0,
  fee_idr: 0,
  status: 'paid',
  coupon_code: 'ILAEARLYACCESS2027',
  period_start: { utc: '2027-01-01T00:00:00Z', wib: '01 Jan 2027 07:00', ny: '' },
  period_end: { utc: '2027-01-31T00:00:00Z', wib: '31 Jan 2027 07:00', ny: '' },
  created_at: { utc: '2026-12-25T21:36:00Z', wib: '26 Des 2026 04:36', ny: '' },
  paid_at: { utc: '2026-12-25T21:36:00Z', wib: '26 Des 2026 04:36', ny: '' },
  expires_at: { utc: '2026-12-26T21:36:00Z', wib: '27 Des 2026 04:36', ny: '' },
}

describe('invoice-pdf generator (Editorial Stripe-style A4 PDF)', () => {
  it('embeds the official ILA logo XObject and renders clean editorial Receipt & Invoice for $0 promotion', () => {
    const receiptPdf = decodeLatin1(
      buildInvoicePdfBytes(PREREG_FREE_INVOICE, 'receipt', {
        name: 'panduair',
        email: 'panduair0@gmail.com',
      }),
    )

    expect(receiptPdf.startsWith('%PDF-1.4\n')).toBe(true)
    expect(receiptPdf).toContain('/Subtype /Image')
    expect(receiptPdf).toContain('/Filter /DCTDecode')
    expect(receiptPdf).toContain('/Im1 Do')
    expect(receiptPdf).toContain('xref\n')
    expect(receiptPdf.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(receiptPdf).toContain('(Receipt)')
    expect(receiptPdf).toContain('(Imaginary Liquidity)')
    expect(receiptPdf).toContain('(Bill to)')
    expect(receiptPdf).toContain('($0.00 paid on December 26, 2026)')
    expect(receiptPdf).toContain('(Promotion ILAEARLYACCESS2027)')
    expect(receiptPdf).toContain('(Payment history)')
    expect(receiptPdf).toContain('(RCP-20261225-B8FE58)')
    expect(receiptPdf).toContain('(ILA Plus, 2 broker accounts)')
    expect(receiptPdf).toContain('(Jan 1, 2027 to Jan 31, 2027)')
    expect(receiptPdf).toContain('(Page 1 of 1)')

    const invoicePdf = decodeLatin1(
      buildInvoicePdfBytes(PREREG_FREE_INVOICE, 'invoice', {
        name: 'panduair',
        email: 'panduair0@gmail.com',
      }),
    )
    expect(invoicePdf).toContain('(Invoice)')
    expect(invoicePdf).toContain('(Date of issue)')
    expect(invoicePdf).toContain('(Amount due)')
    expect(invoicePdf).toContain('(Payment history)')
  })

  it('renders paid crypto USDT and fiat IDR receipts with consistent gateway & FX details', () => {
    const cryptoInvoice: InvoiceDocumentData = {
      number: 'ILA-2026-0991',
      plan_code: 'plus',
      billing_action: 'upgrade',
      rail: 'crypto',
      payable_currency: 'USD',
      amount_usd_cents: 500,
      total_usd_cents: 500,
      status: 'paid',
      gateway: 'oxapay',
      gateway_ref: 'OXA-TRACK-882910',
      payment_method: 'USDT_BEP20',
      created_at: { utc: '2026-12-27T08:00:00Z', wib: '27 Des 2026 15:00', ny: '' },
      paid_at: { utc: '2026-12-27T08:05:00Z', wib: '27 Des 2026 15:05', ny: '' },
    }
    const cryptoPdf = decodeLatin1(buildInvoicePdfBytes(cryptoInvoice, 'receipt'))
    expect(cryptoPdf).toContain('(USDT BEP20 via OxaPay)')
    expect(cryptoPdf).toContain('(Ref. OXA-TRACK-882910)')
    expect(cryptoPdf).toContain('($5.00 USDT paid on December 27, 2026)')
    expect(formatReceiptNumber('ILA-2026-0991')).toBe('RCP-2026-0991')

    const fiatInvoice: InvoiceDocumentData = {
      number: 'INV-2026-0555',
      plan_code: 'basic',
      rail: 'fiat',
      payable_currency: 'IDR',
      amount_usd_cents: 300,
      total_usd_cents: 300,
      fx_rate: 18420,
      total_idr: 55260,
      fee_idr: 4000,
      status: 'paid',
      gateway: 'duitku',
      gateway_ref: 'DS199201',
      payment_method: 'BC',
      created_at: { utc: '2026-12-27T09:00:00Z', wib: '27 Des 2026 16:00', ny: '' },
      paid_at: { utc: '2026-12-27T09:03:00Z', wib: '27 Des 2026 16:03', ny: '' },
    }
    const fiatPdf = decodeLatin1(buildInvoicePdfBytes(fiatInvoice, 'receipt'))
    expect(fiatPdf).toContain('(BCA Virtual Account via Duitku)')
    expect(fiatPdf).toContain('(Charged IDR 59,260 at 1 USD = 18,420 IDR, Ref. DS199201)')
    expect(fiatPdf).toContain('(IDR 59,260)')
  })

  it('refuses receipt download for pending invoices and escapes parentheses safely', () => {
    const pending: InvoiceDocumentData = {
      number: 'INV-2026-0111',
      plan_code: 'basic',
      total_usd_cents: 300,
      status: 'pending',
      created_at: { utc: '2026-12-27T09:00:00Z', wib: '27 Des 2026 16:00', ny: '' },
      expires_at: { utc: '2026-12-28T09:00:00Z', wib: '28 Des 2026 16:00', ny: '' },
    }

    expect(downloadReceiptPdf(pending)).toBe(false)

    const pdf = decodeLatin1(
      buildInvoicePdfBytes(pending, 'invoice', {
        name: 'Ryan (Founder) \\ ILA',
        email: 'ryan@ilatrading.com',
      }),
    )
    expect(pdf).toContain('(Pending payment)')
    expect(pdf).toContain('(Payment instructions)')
    expect(pdf).toContain('(Ryan \\(Founder\\) \\\\ ILA)')
  })
})
