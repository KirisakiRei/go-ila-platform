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
  number: 'INV-20261227-0042',
  plan_code: 'basic',
  billing_action: 'new',
  rail: 'fiat',
  payable_currency: 'USD',
  amount_usd_cents: 300,
  discount_usd_cents: 300,
  total_usd_cents: 0,
  total_idr: 0,
  fee_idr: 0,
  status: 'paid',
  coupon_code: 'PREREG2026',
  period_start: { utc: '2027-01-01T00:00:00Z', wib: '01 Jan 2027 07:00', ny: '' },
  period_end: { utc: '2027-02-01T00:00:00Z', wib: '01 Feb 2027 07:00', ny: '' },
  created_at: { utc: '2026-12-27T07:20:00Z', wib: '27 Des 2026 14:20', ny: '' },
  paid_at: { utc: '2026-12-27T07:20:00Z', wib: '27 Des 2026 14:20', ny: '' },
  expires_at: { utc: '2026-12-27T07:20:00Z', wib: '27 Des 2026 14:20', ny: '' },
}

describe('invoice-pdf generator (English A4 vector PDF)', () => {
  it('generates valid PDF 1.4 invoice & receipt for $0 pre-register promo', () => {
    const invoicePdf = decodeLatin1(
      buildInvoicePdfBytes(PREREG_FREE_INVOICE, 'invoice', {
        name: 'Budi Santoso',
        email: 'budi@example.com',
      }),
    )

    expect(invoicePdf.startsWith('%PDF-1.4\n')).toBe(true)
    expect(invoicePdf).toContain('xref\n')
    expect(invoicePdf.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(invoicePdf).toContain('(INVOICE)')
    expect(invoicePdf).toContain('(BILL TO)')
    expect(invoicePdf).toContain('(Budi Santoso)')
    expect(invoicePdf).toContain('(Promo Discount \\(PREREG2026\\))')
    expect(invoicePdf).toContain('(Promo Voucher \\(PREREG2026\\))')
    expect(invoicePdf).toContain('(TOTAL DUE)')
    expect(invoicePdf).toContain('($0.00)')
    expect(invoicePdf).toContain('(Jan 1, 2027 - Feb 1, 2027)')

    const receiptPdf = decodeLatin1(
      buildInvoicePdfBytes(PREREG_FREE_INVOICE, 'receipt', {
        name: 'Budi Santoso',
        email: 'budi@example.com',
      }),
    )

    expect(receiptPdf.startsWith('%PDF-1.4\n')).toBe(true)
    expect(receiptPdf).toContain('(PAYMENT RECEIPT)')
    expect(receiptPdf).toContain('(RECEIVED FROM)')
    expect(receiptPdf).toContain('(RCP-20261227-0042)')
    expect(receiptPdf).toContain('(AMOUNT PAID)')
    expect(receiptPdf).toContain('(Balance Due)')
    expect(receiptPdf).toContain('(Internal Promo Activation \\(Free\\))')
  })

  it('generates paid crypto USDT and fiat IDR receipts with gateway details', () => {
    const cryptoInvoice: InvoiceDocumentData = {
      number: 'ILA-2026-0991',
      plan_code: 'plus_2',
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
    expect(cryptoPdf).toContain('(OxaPay \\(Crypto - USDT BEP20\\))')
    expect(cryptoPdf).toContain('(OXA-TRACK-882910)')
    expect(cryptoPdf).toContain('($5.00 USDT)')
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
    expect(fiatPdf).toContain('(Duitku \\(Fiat - IDR\\))')
    expect(fiatPdf).toContain('(BCA Virtual Account)')
    expect(fiatPdf).toContain('(1 USD = IDR 18,420)')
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
    expect(pdf).toContain('(PENDING PAYMENT)')
    expect(pdf).toContain('(Ryan \\(Founder\\) \\\\ ILA)')
  })
})
