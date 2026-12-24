import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toNumber } from '../../../shared/format/sum'
import { Trash2 } from '../../../shared/ui/icons'
import type { DriverReportData } from '../../reports/types'
import { newId } from '../offline/store'
import { amountOf, chipsOf, lastUsed, today, type DraftLine, type DraftMove, type TripDraft } from './draft'
import { AmountRow, Chips, DayRow, Head, InputRow, PickRow, Primary, Switch } from './ui'

export interface FormProps { data: DriverReportData; draft: TripDraft; onSaveLine: (l: DraftLine) => void; onSaveMove: (m: DraftMove) => void; onRemove: (key: string) => void; onBack: () => void }

function Shell({ title, onBack, onRemove, children, onSave, ready }: { title: string; onBack: () => void; onRemove?: () => void; children: ReactNode; onSave: () => void; ready: boolean }) {
  const { t } = useTranslation()
  return (
    <form className="flex min-h-full flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ready) onSave() }}>
      <Head title={title} onBack={onBack} note={onRemove ? (
        <button type="button" aria-label={t('common.delete')} title={t('common.delete')} onClick={onRemove} className="grid size-10 place-items-center rounded-control text-red-600 dark:text-red-400"><Trash2 className="size-5" aria-hidden="true" /></button>
      ) : null} />
      {children}
      <div className="mt-auto pt-2"><Primary disabled={!ready} onClick={onSave}>{t('driver.money.save')}</Primary></div>
    </form>
  )
}

const plain = (v: string | null | undefined): string => { const n = toNumber(v); return n ? String(n).replace('.', ',') : '' }
const codesOf = (data: DriverReportData) => data.currencies.map((c) => c.code)
const countriesOf = (data: DriverReportData) => data.form.countries.map((c) => ({ value: c.code, label: c.name }))

/** Правка расхода. Новый расход пишется прямо на главном экране рейса. */
export function ExpenseForm({ line, data, draft, onSaveLine, onRemove, onBack }: FormProps & { line: DraftLine }) {
  const { t } = useTranslation()
  const [amount, setAmount] = useState(plain(line.amount))
  const [currency, setCurrency] = useState(line.currency)
  const [note, setNote] = useState(line.note)
  const [country, setCountry] = useState(line.country ?? '')
  const [on, setOn] = useState(line.spent_on)
  const value = amountOf(amount)
  return (
    <Shell title={t('reports.lines.expense')} onBack={onBack} onRemove={() => { onRemove(line.key) }} ready={value !== null && note.trim() !== ''}
      onSave={() => { onSaveLine({ ...line, amount: value ?? '', currency, note: note.trim(), category: note.trim() === line.note ? line.category : '', country, spent_on: on, confirmed: true }) }}>
      <AmountRow label={t('reports.lines.amount')} amount={amount} onAmount={setAmount} currency={currency} onCurrency={setCurrency} codes={codesOf(data)} />
      <InputRow label={t('driver.money.what')} value={note} onChange={setNote} />
      <Chips label={t('driver.money.often')} items={chipsOf(draft, data.form).map((x) => ({ value: x, label: x }))} value={note} onPick={setNote} />
      <PickRow label={t('driver.money.country')} value={country} options={[...(country ? [] : [{ value: '', label: '-' }]), ...countriesOf(data)]} onChange={setCountry} />
      <DayRow label={t('reports.lines.date')} value={on} max={today()} onChange={setOn} />
    </Shell>
  )
}

/** Заправка: деньгами или топливной картой компании (карта - только литры). */
export function FuelForm({ line, data, draft, onSaveLine, onRemove, onBack, country: at, day }: FormProps & { line?: DraftLine; country: string; day: string }) {
  const { t } = useTranslation()
  const last = lastUsed(draft, data.form, codesOf(data))
  const [card, setCard] = useState(line?.fuel_card ?? false)
  const [reefer, setReefer] = useState(line?.reefer ?? false)
  const [liters, setLiters] = useState(plain(line?.liters))
  const [amount, setAmount] = useState(plain(line?.amount))
  const [currency, setCurrency] = useState(line?.currency ?? last.currency)
  const [city, setCity] = useState(line?.city ?? '')
  const [country, setCountry] = useState(line?.country || at)
  const [on, setOn] = useState(line?.spent_on ?? day)
  const volume = amountOf(liters)
  const value = card ? '0' : amountOf(amount)
  return (
    <Shell title={t('reports.lines.fuel')} onBack={onBack} onRemove={line ? () => { onRemove(line.key) } : undefined} ready={volume !== null && value !== null}
      onSave={() => { onSaveLine({ ...(line ?? { key: newId(), note: '', source: 'manual' }), kind: 'fuel', category: 'FUEL', amount: value ?? '', currency, liters: volume, spent_on: on, country, city: city.trim(), fuel_card: card, reefer: reefer && data.form.reefer, confirmed: true }) }}>
      <Switch label={t('driver.money.paidBy')} value={card ? 'card' : 'money'} onChange={(v) => { setCard(v === 'card') }} options={[{ value: 'money', label: t('driver.money.byMoney') }, { value: 'card', label: t('driver.money.byCard') }]} />
      {data.form.reefer ? <Switch label={t('driver.money.fuelFor')} value={reefer ? 'reefer' : 'truck'} onChange={(v) => { setReefer(v === 'reefer') }} options={[{ value: 'truck', label: t('driver.money.truck') }, { value: 'reefer', label: t('driver.money.reefer') }]} /> : null}
      <InputRow big label={t('reports.lines.liters')} mode="decimal" value={liters} onChange={setLiters} />
      {card ? <p className="text-sm text-muted">{t('driver.money.cardHint')}</p> : <AmountRow label={t('reports.lines.amount')} amount={amount} onAmount={setAmount} currency={currency} onCurrency={setCurrency} codes={codesOf(data)} />}
      <InputRow label={t('driver.money.city')} value={city} onChange={setCity} />
      <PickRow label={t('driver.money.country')} value={country} options={countriesOf(data)} onChange={setCountry} />
      <DayRow label={t('reports.lines.date')} value={on} max={today()} onChange={setOn} />
    </Shell>
  )
}

/** Водителю дали деньги: наличными или переводом на его карту. */
export function IncomeForm({ move, data, draft, onSaveMove, onRemove, onBack, day }: FormProps & { move?: DraftMove; day: string }) {
  const { t } = useTranslation()
  const last = [...draft.moves].reverse().find((m) => m.kind !== 'exchange')?.currency ?? codesOf(data)[0] ?? 'KZT'
  const [kind, setKind] = useState<'cash' | 'transfer'>(move?.kind === 'cash' ? 'cash' : 'transfer')
  const [amount, setAmount] = useState(plain(move?.amount))
  const [currency, setCurrency] = useState(move?.currency ?? last)
  const [on, setOn] = useState(move?.on ?? day)
  const value = amountOf(amount)
  return (
    <Shell title={t('driver.money.income')} onBack={onBack} onRemove={move ? () => { onRemove(move.key) } : undefined} ready={value !== null}
      onSave={() => { onSaveMove({ ...(move ?? { key: newId(), note: '', source: 'manual' }), kind, amount: value ?? '', currency, to_amount: null, to_currency: null, on, unsure: false }) }}>
      <Switch label={t('driver.money.income')} value={kind} onChange={(v) => { setKind(v === 'cash' ? 'cash' : 'transfer') }} options={[{ value: 'transfer', label: t('driver.money.toCard') }, { value: 'cash', label: t('driver.money.cash') }]} />
      <AmountRow label={t('reports.lines.amount')} amount={amount} onAmount={setAmount} currency={currency} onCurrency={setCurrency} codes={codesOf(data)} />
      <DayRow label={t('reports.lines.date')} value={on} max={today()} onChange={setOn} />
    </Shell>
  )
}

export function ExchangeForm({ move, data, draft, onSaveMove, onRemove, onBack, day }: FormProps & { move?: DraftMove; day: string }) {
  const { t } = useTranslation()
  const codes = codesOf(data)
  const last = lastUsed(draft, data.form, codes).currency
  const [gave, setGave] = useState(plain(move?.amount))
  const [from, setFrom] = useState(move?.currency ?? last)
  const [got, setGot] = useState(plain(move?.to_amount))
  const [to, setTo] = useState(move?.to_currency ?? codes.find((c) => c !== last) ?? '')
  const [on, setOn] = useState(move?.on ?? day)
  const a = amountOf(gave)
  const b = amountOf(got)
  return (
    <Shell title={t('driver.money.exchange')} onBack={onBack} onRemove={move ? () => { onRemove(move.key) } : undefined} ready={a !== null && b !== null && from !== to && to !== ''}
      onSave={() => { onSaveMove({ ...(move ?? { key: newId(), note: '', source: 'manual' }), kind: 'exchange', amount: a ?? '', currency: from, to_amount: b, to_currency: to, on, unsure: false }) }}>
      <AmountRow label={t('driver.money.gave')} amount={gave} onAmount={setGave} currency={from} onCurrency={(c) => { if (c === to) setTo(from); setFrom(c) }} codes={codes} />
      <AmountRow label={t('driver.money.got')} amount={got} onAmount={setGot} currency={to} onCurrency={(c) => { if (c === from) setFrom(to); setTo(c) }} codes={codes} />
      <DayRow label={t('reports.lines.date')} value={on} max={today()} onChange={setOn} />
    </Shell>
  )
}
