import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../shared/ui/Button'
import { IconButton } from '../../shared/ui/IconButton'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { ArrowLeftRight, Check, Undo2 } from '../../shared/ui/icons'
import type { CashGap, CashKind, FixBody } from './types'

const CURRENCIES = ['KZT', 'RUB', 'CNY', 'EUR', 'USD', 'BYN']
type Panel = 'exchange' | 'misread' | null

/** Разница наличных: сначала причина, которую нашла система, затем выбор офиса. Сумму можно разбить на части. */
export function CashRemark({ gap, checkKey, settled, busy, onFix }: { gap: CashGap; checkKey?: string; /** разница закрыта: показываем только принятые решения */ settled?: boolean; busy: boolean; onFix: (body: FixBody) => void }) {
  const { t } = useTranslation()
  const diff = Number(gap.diff)
  const size = String(Math.abs(diff))
  const asked = gap.remaining === null
  const askedIn = gap.received === null
  const open = !settled && !asked && !askedIn && Math.abs(diff) > 1
  const [amount, setAmount] = useState(size)
  const [manual, setManual] = useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const [other, setOther] = useState(gap.currency === 'KZT' ? 'RUB' : 'KZT')
  const [otherAmount, setOtherAmount] = useState('')
  const [received, setReceived] = useState(gap.received === null ? '' : String(Number(gap.received)))
  const [remaining, setRemaining] = useState(gap.remaining === null ? '' : String(Number(gap.remaining)))
  const decide = (kind: CashKind, extra?: { other_currency: string; other_amount: string }) => { onFix({ cash: { kind, currency: gap.currency, amount, ...extra } }) }
  const toggle = (next: Panel) => { setPanel(panel === next ? null : next) }
  const saveHeader = (key: 'cash_received' | 'cash_remaining', value: string) => { onFix({ set: { target: 'cash', key, currency: gap.currency, value } }) }
  const sum = (value: number) => ({ sum: `${value.toLocaleString('ru-RU')} ${gap.currency}` })
  const transfer = Number(gap.transfer ?? 0)
  const header = {
    cash_received: ['received', received, setReceived],
    cash_remaining: ['remaining', remaining, setRemaining],
  } as const
  const headerField = (key: keyof typeof header) => {
    const [name, value, set] = header[key]
    return (
      <div key={key} className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><TextField label={t(`reports.cash.${name}`, { currency: gap.currency })} inputMode="decimal" value={value} onChange={(e) => { set(e.target.value) }} /></div>
        <Button variant="primary" icon={Check} aria-label={t(`reports.cash.${name}Save`)} title={t(`reports.cash.${name}Save`)} disabled={busy || value.trim() === ''} onClick={() => { saveHeader(key, value) }} />
      </div>
    )
  }
  return (
    <div className="space-y-2" data-testid="cash-remark">
      {gap.entries.length > 0 ? (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface text-sm">
          {gap.entries.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-2 py-1 pl-3 pr-1">
              <span className="min-w-0">{e.text}{e.auto ? <span className="block text-xs text-muted">{t('reports.cash.auto')}</span> : null}</span>
              <IconButton icon={Undo2} label={t('reports.cash.undo')} disabled={busy} onClick={() => { onFix({ undo_cash: e.id }) }} />
            </li>
          ))}
        </ul>
      ) : null}
      {asked && !settled ? (
        <>
          <div className="grid grid-cols-1 gap-2">
            {diff > 0 ? <Button disabled={busy} onClick={() => { saveHeader('cash_remaining', gap.diff) }}>{t('reports.cash.asExpected', sum(diff))}</Button> : null}
            <Button disabled={busy} onClick={() => { saveHeader('cash_remaining', '0') }}>{t('reports.cash.zero')}</Button>
          </div>
          {headerField('cash_remaining')}
        </>
      ) : null}
      {askedIn && !settled ? (
        <>
          <div className="grid grid-cols-1 gap-2">
            {diff < 0 ? <Button disabled={busy} onClick={() => { saveHeader('cash_received', String(-diff)) }}>{t('reports.cash.inExpected', sum(-diff))}</Button> : null}
            {transfer > 0 && transfer !== -diff ? <Button disabled={busy} onClick={() => { saveHeader('cash_received', String(transfer)) }}>{t('reports.cash.inTransfer', sum(transfer))}</Button> : null}
            {Number(gap.remaining) === 0
              ? <Button disabled={busy} onClick={() => { onFix({ resolve: checkKey }) }}>{t('reports.cash.noCash')}</Button>
              : <Button disabled={busy} onClick={() => { saveHeader('cash_received', '0') }}>{t('reports.cash.inZero')}</Button>}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">{headerField('cash_received')}{headerField('cash_remaining')}</div>
        </>
      ) : null}
      {open && gap.hints.length > 0 ? gap.hints.map((h) => (
        <div key={h.label} className="space-y-2 rounded-card border border-line bg-surface p-3 text-sm" data-testid="cash-hint">
          <p>{h.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" className="h-auto min-h-9 whitespace-normal py-1.5" disabled={busy} onClick={() => { onFix(h.body) }}>{h.label}</Button>
            {manual ? null : <Button onClick={() => { setManual(true) }}>{t('reports.cash.other')}</Button>}
          </div>
        </div>
      )) : null}
      {open && (manual || gap.hints.length === 0) ? (
        <>
          <TextField label={t('reports.cash.amount', { currency: gap.currency })} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value) }} />
          <div className="grid gap-2 sm:grid-cols-2">
            {diff > 0 ? (
              <>
                <Button disabled={busy} onClick={() => { decide('expense') }}>{t('reports.cash.expense')}</Button>
                <Button disabled={busy} onClick={() => { decide('handover') }}>{t('reports.cash.handover')}</Button>
                <Button variant="dangerSoft" disabled={busy} onClick={() => { decide('shortage') }}>{t('reports.cash.shortage')}</Button>
              </>
            ) : (
              <>
                <Button disabled={busy} onClick={() => { decide('transfer') }}>{t('reports.cash.transfer')}</Button>
                <Button disabled={busy} onClick={() => { decide('own') }}>{t('reports.cash.own')}</Button>
              </>
            )}
            <Button aria-expanded={panel === 'exchange'} onClick={() => { toggle('exchange') }}>{t('reports.cash.exchange')}</Button>
            <Button aria-expanded={panel === 'misread'} onClick={() => { toggle('misread') }}>{t('reports.cash.misread')}</Button>
          </div>
          {panel === 'exchange' ? (
            <div className="flex items-end gap-2">
              <Select fieldClassName="w-28" label={t('reports.cash.currency')} value={other} onChange={setOther} options={CURRENCIES.filter((c) => c !== gap.currency).map((c) => ({ value: c, label: c }))} />
              <div className="min-w-0 flex-1"><TextField label={t(diff > 0 ? 'reports.cash.gotOther' : 'reports.cash.gaveOther')} inputMode="decimal" value={otherAmount} onChange={(e) => { setOtherAmount(e.target.value) }} /></div>
              <Button variant="primary" icon={ArrowLeftRight} aria-label={t('reports.cash.saveExchange')} title={t('reports.cash.saveExchange')} disabled={busy || otherAmount.trim() === ''} onClick={() => { decide('exchange', { other_currency: other, other_amount: otherAmount }) }} />
            </div>
          ) : null}
          {panel === 'misread' ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {headerField('cash_received')}{headerField('cash_remaining')}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
