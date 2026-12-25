import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useWriteBlockReason } from '../../shared/auth/useCanWrite'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { EmptyState } from '../../shared/ui/EmptyState'
import { ReceiptText, Send } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { useInvoices, useReadyInvoices } from './hooks'
import { invoiceTotals } from './invoiceMath'
import { useShortMoney } from './profit'
import { SendDraft } from './SendDraft'
import { StatusBadge } from './StatusBadge'
import type { Invoice } from './types'

const SENT = { direction: 'out', status: '', client: null, carrier: null, order: null, date_from: '', date_to: '', search: '', page: 1, pageSize: 30 } as const

/** «Готовы к отправке»: счета, которые система подготовила сама после завершённых рейсов; ниже - недавно отправленные. */
export function ReadyInvoicesPage() {
  const { t } = useTranslation()
  const short = useShortMoney()
  const block = useWriteBlockReason('finance.update')
  const ready = useReadyInvoices()
  const recent = useInvoices(SENT).data?.results ?? []
  const [sending, setSending] = useState<Invoice | null>(null)
  const sent = recent.filter((i) => i.status === 'issued').slice(0, 10)
  const rows = ready.data?.results ?? []
  const row = (i: Invoice, end: ReactNode) => (
    <li key={i.id} className="flex items-center gap-3 px-4 py-3">
      <Link to={`/finance/invoices/${String(i.id)}`} className="group min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold group-hover:text-brand-700 dark:group-hover:text-brand-200">{i.client?.name ?? '—'}</span>
        <span className="block truncate text-[13px] text-muted">{[i.number ? t('finance.ready.number', { number: i.number }) : '', i.order ? t('finance.ready.order', { number: i.order.number }) : ''].filter(Boolean).join(' · ') || i.items[0]?.title}</span>
        <span className="mt-0.5 block text-base font-bold tabular-nums">{short(invoiceTotals(i).gross, i.currency.code)}</span>
      </Link>
      {end}
    </li>
  )
  return (
    <div className="space-y-4">
      <PageHeader icon={ReceiptText} title={t('finance.ready.title')} back={{ to: '/finance?tab=invoices', label: t('finance.invoices.backToList') }}
        meta={rows.length > 0 ? <Badge tone="info">{ready.data?.count}</Badge> : undefined} />
      {ready.isError ? <Banner kind="error">{errorMessage(ready.error, t)}</Banner> : null}
      {ready.isPending ? <Spinner label={t('common.loading')} /> : rows.length === 0 ? <EmptyState title={t('finance.ready.empty')} hint={t('finance.ready.emptyHint')} /> : (
        <ul aria-label={t('finance.ready.title')} className="divide-y divide-line rounded-card border border-line bg-surface shadow-card">
          {rows.map((i) => row(i, (
            <button type="button" disabled={block !== null} title={block === null ? t('finance.ready.send') : t(block === 'readonly' ? 'readonly.writeDisabled' : 'common.noPermission')}
              aria-label={`${t('finance.ready.send')}: ${i.client?.name ?? ''}`} onClick={() => { setSending(i) }}
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white hover:bg-brand-800 active:scale-95 disabled:opacity-40">
              <Send className="size-[18px]" aria-hidden="true" />
            </button>
          )))}
        </ul>
      )}
      {sent.length > 0 ? (
        <section aria-label={t('finance.ready.sent')}>
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted">{t('finance.ready.sent')}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface shadow-card">{sent.map((i) => row(i, <StatusBadge status={i.display_status} />))}</ul>
        </section>
      ) : null}
      {sending ? <SendDraft invoice={sending} onClose={() => { setSending(null) }} /> : null}
    </div>
  )
}
