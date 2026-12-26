import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { digits, sum } from '../../../shared/format/sum'
import { ArrowLeftRight, Fuel, MessageSquare, Plus } from '../../../shared/ui/icons'
import type { DriverReportData } from '../../reports/types'
import type { DriverTripDetail } from '../types'
import { newId } from '../offline/store'
import { useEntryText } from './ChatView'
import { amountOf, chipsOf, isDuplicate, lastUsed, lineGroup, moveGroup, today, type DraftLine, type DraftMove, type Group, type TripDraft } from './draft'
import { ReceiptButton, type DocType } from './Photos'
import { AmountRow, Chips, DayRow, InputRow, PickRow, Primary, Row, Rows, Tile, useDayText } from './ui'

/** Записи рейса, новые сверху. group - только один вид (открыт из сводки отчёта). */
export function Entries({ data, draft, onOpen, group, limit }: { data: DriverReportData; draft: TripDraft; onOpen?: (key: string) => void; group?: Group; limit?: number }) {
  const { t } = useTranslation()
  const day = useDayText()
  const country = (code?: string) => data.form.countries.find((c) => c.code === code)?.name
  const lines = draft.lines.filter((l) => !group || lineGroup(l) === group).map((l, i) => {
    const doubled = isDuplicate(l, draft.lines)
    const fuel = l.kind === 'fuel'
    return {
      key: l.key, on: l.spent_on, i, title: fuel ? t(l.fuel_card ? 'driver.money.fuelCard' : 'reports.lines.fuel') : l.note || t('reports.lines.expense'), warn: doubled,
      note: doubled ? t('reports.driver.duplicate') : [day(l.spent_on), l.city, country(l.country), l.source === 'sheet' ? t('reports.driver.fromSheet') : ''].filter(Boolean).join(' · '),
      value: l.fuel_card ? t('reports.driver.litersShort', { value: digits(l.liters) }) : `−${sum(l.amount, l.currency)}`, open: true,
    }
  })
  const text = useEntryText()
  const moves = draft.moves.filter((m) => !group || moveGroup(m) === group).map((m, i) => ({
    key: m.key, on: m.on, i: i + 1000, warn: false, note: [day(m.on), m.source === 'sheet' ? t('reports.driver.fromSheet') : ''].filter(Boolean).join(' · '),
    title: m.kind === 'exchange' ? text.move(m) : t(`driver.money.kinds.${m.kind}`), value: m.kind === 'exchange' ? '' : `+${sum(m.amount, m.currency)}`, open: m.kind !== 'carry' && m.kind !== 'issued',
  }))
  const all = [...lines, ...moves].sort((a, b) => b.on.localeCompare(a.on) || b.i - a.i)
  if (all.length === 0) return <p className="py-2 text-sm text-muted">{t('driver.money.noEntries')}</p>
  return <Rows label={t('driver.money.entries')}>{all.slice(0, limit).map((x) => <Row key={x.key} testId="entry" title={x.title} note={x.note} warn={x.warn} value={x.value} onClick={onOpen && x.open ? () => { onOpen(x.key) } : undefined} />)}</Rows>
}

/** Главный экран рейса: расход записывается сразу, остальное - одной кнопкой. */
export function HomeView({ tripId, data, draft, trip, types, country, onCountry, day, onDay, onAdd, go, flush }: {
  tripId: number; data: DriverReportData; draft: TripDraft; trip?: DriverTripDetail; types: DocType[]
  country: string; onCountry: (c: string) => void; day: string; onDay: (d: string) => void
  onAdd: (lines: DraftLine[], moves: DraftMove[]) => void; go: (view: string, extra?: Record<string, string>) => void; flush: () => Promise<void>
}) {
  const { t } = useTranslation()
  const codes = data.currencies.map((c) => c.code)
  const [amount, setAmount] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const currency = picked ?? lastUsed(draft, data.form, codes).currency
  const value = amountOf(amount)
  const save = () => {
    if (value === null || note.trim() === '') return
    onAdd([{ key: newId(), kind: 'expense', category: '', amount: value, currency, liters: null, spent_on: day, note: note.trim(), country, source: 'manual' }], [])
    setAmount('')
    setNote('')
  }
  const count = draft.lines.length + draft.moves.length
  const km = trip?.current_odometer_km ?? null
  const hours = trip?.current_engine_hours ?? null
  const fresh = draft.lines.length === 0 && (km !== null || hours !== null)
  return (
    <div className="flex min-h-full flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <PickRow bare label={t('driver.money.country')} value={country} options={data.form.countries.map((c) => ({ value: c.code, label: c.name }))} onChange={onCountry} />
        <DayRow bare label={t('reports.lines.date')} value={day} max={today()} onChange={onDay} />
      </div>
      <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); save() }}>
        <h2 className="font-semibold">{t('driver.money.newExpense')}</h2>
        <AmountRow label={t('reports.lines.amount')} amount={amount} onAmount={setAmount} currency={currency} onCurrency={setPicked} codes={codes} />
        <InputRow label={t('driver.money.what')} value={note} onChange={setNote} />
        <Chips label={t('driver.money.often')} items={chipsOf(draft, data.form).map((x) => ({ value: x, label: x }))} value={note} onPick={setNote} />
        <ReceiptButton tripId={tripId} types={types} flush={flush}><Primary disabled={value === null || note.trim() === ''} onClick={save}>{t('driver.money.save')}</Primary></ReceiptButton>
      </form>
      <div className="grid grid-cols-4 gap-2">
        <Tile icon={Fuel} label={t('reports.lines.fuel')} onClick={() => { go('fuel') }} />
        <Tile icon={Plus} label={t('driver.money.incomeShort')} onClick={() => { go('income') }} />
        <Tile icon={ArrowLeftRight} label={t('driver.money.exchangeShort')} onClick={() => { go('exchange') }} />
        <Tile icon={MessageSquare} label={t('driver.money.chat')} onClick={() => { go('chat') }} />
      </div>
      {count > 0 ? <Entries data={data} draft={draft} limit={5} onOpen={(key) => { go('edit', { key }) }} /> : null}
      {count > 5 ? <button type="button" className="min-h-10 text-sm font-semibold text-brand-700 dark:text-brand-300" onClick={() => { go('list') }}>{t('driver.money.allEntries', { count })}</button> : null}
      {fresh ? (
        <Rows label={t('driver.money.fromLast')}>
          {km !== null ? <Row title={t('driver.money.km')} note={t('driver.money.fromLast')} value={digits(km)} /> : null}
          {data.form.reefer && hours !== null ? <Row title={t('driver.money.hours')} note={t('driver.money.fromLast')} value={digits(hours)} /> : null}
        </Rows>
      ) : null}
      <div className="mt-auto pt-2">
        {data.form.completed ? <Primary onClick={() => { go('report') }}>{t('driver.money.toReport')}</Primary>
          : trip?.actions.includes('complete') ? <Primary quiet onClick={() => { go('finish') }}>{t('driver.actions.complete')}</Primary>
            : null}
      </div>
    </div>
  )
}
