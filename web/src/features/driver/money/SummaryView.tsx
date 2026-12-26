import { useTranslation } from 'react-i18next'
import { digits, sign, sum, toNumber } from '../../../shared/format/sum'
import { Banner } from '../../../shared/ui/Banner'
import { Check, Pencil, Plus } from '../../../shared/ui/icons'
import type { DriverReportData } from '../../reports/types'
import { useEntryText } from './ChatView'
import { isDoubt, lineGroup, moveGroup, usedCurrencies, type Group, type TripDraft } from './draft'
import { FieldInput } from './FieldInput'
import { PhotoStep, type DocType } from './Photos'
import { HeaderSummary } from './SheetHeader'
import { Primary, Row, Rows } from './ui'
import type { DraftState } from './useTripDraft'

/** Строки сводки: сколько чего записано. Ничего расчётного - остаток и суточные считает офис. */
export function GroupRows({ draft, onOpen }: { draft: TripDraft; onOpen?: (g: Group) => void }) {
  const { t } = useTranslation()
  const text = useEntryText()
  const of = (g: Group) => draft.lines.filter((l) => lineGroup(l) === g)
  const liters = (g: Group) => t('reports.driver.litersShort', { value: digits(of(g).reduce((s, l) => s + (toNumber(l.liters) ?? 0), 0)) })
  const income = draft.moves.filter((m) => moveGroup(m) === 'money')
  const swaps = draft.moves.filter((m) => m.kind === 'exchange')
  const received = new Map<string, number>()
  for (const m of income) received.set(m.currency, (received.get(m.currency) ?? 0) + (toNumber(m.amount) ?? 0))
  const rows: { group: Group; title: string; count: number; note: string }[] = [
    { group: 'expense', title: t('driver.money.expenses'), count: of('expense').length, note: '' },
    { group: 'fuel', title: t('driver.money.fuelMoney'), count: of('fuel').length, note: liters('fuel') },
    { group: 'card', title: t('driver.money.fuelCard'), count: of('card').length, note: liters('card') },
    { group: 'money', title: t('driver.money.income'), count: income.length, note: [...received].map(([c, v]) => sum(v, c)).join(', ') },
    { group: 'exchange', title: t('driver.money.exchange'), count: swaps.length, note: swaps.length === 1 && swaps[0] ? text.move(swaps[0]).replace(/^[^:]*: /, '') : '' },
  ]
  return <>{rows.filter((r) => r.count > 0 || r.group === 'expense').map((r) => <Row key={r.group} testId={`sum-${r.group}`} title={r.title} note={r.count > 0 ? r.note : ''} value={r.count} onClick={onOpen && r.count > 0 ? () => { onOpen(r.group) } : undefined} />)}</>
}

/** Отчёт за рейс: проверить, дополнить, приложить лист и сдать. */
export function SummaryView({ tripId, data, state, types, canFinish, over, go }: { tripId: number; data: DriverReportData; state: DraftState; types: DocType[]; canFinish: boolean; over: boolean; go: (view: string, extra?: Record<string, string>) => void }) {
  const { t } = useTranslation()
  const { draft, update } = state
  const { report } = data
  const docs = report.documents ?? []
  // лист сфотографирован - пробег, дни и остаток могут быть на нём
  const sheet = docs.some((d) => types.find((x) => x.code === d.doc_type)?.handler === 'sheet')
  const used = usedCurrencies(draft, data.currencies.map((c) => c.code))
  const remaining = draft.trip_data.remaining
  const leftDone = remaining !== undefined && used.every((c) => remaining[c] !== undefined)
  const tripDone = draft.trip_data.arrived_on !== undefined
  const missing = data.fields.some((f) => f.required && (draft.values[f.code] === undefined || draft.values[f.code] === ''))
  const doubts = draft.lines.filter(isDoubt)
  const mark = (ok: boolean) => (ok ? <Check className="size-5 text-emerald-600" role="img" aria-label={t('driver.money.filled')} /> : <span className="text-sm font-medium text-amber-800 dark:text-amber-300">{sheet ? t('driver.money.onSheet') : t('driver.money.fill')}</span>)
  const ready = !missing && !canFinish && over && (sheet || (leftDone && tripDone))
  return (
    <div className="flex min-h-full flex-col gap-3">
      <Rows label={t('driver.money.entries')}>
        <GroupRows draft={draft} onOpen={(kind) => { go('list', { kind }) }} />
        <Row title={t('driver.money.tripData')} testId="sum-trip" value={mark(tripDone)} onClick={() => { go('finish') }} />
        <Row title={t('driver.money.leftShort')} testId="sum-left" note={Object.keys(remaining ?? {}).map(sign).join(' ')} value={mark(leftDone)} onClick={() => { go('left') }} />
      </Rows>
      <Primary quiet onClick={() => { go('entry') }}><Plus className="size-5" aria-hidden="true" />{t('driver.money.addEntry')}</Primary>
      {types.length > 0 ? <PhotoStep title={t('reports.driver.docsStep')} types={types} tripId={tripId} docs={docs} flush={state.flush} /> : null}
      {doubts.length > 0 ? (
        <section className="space-y-2" data-testid="report-doubts" aria-label={t('reports.driver.doubtsTitle', { count: doubts.length })}>
          <h2 className="font-semibold text-amber-900 dark:text-amber-200">{t('reports.driver.doubtsTitle', { count: doubts.length })}</h2>
          {doubts.map((l) => (
            <div key={l.key} className="space-y-2 rounded-card border border-amber-400 bg-amber-50 p-3 text-sm dark:border-amber-600 dark:bg-amber-950/40" data-testid="report-line" data-doubt="true">
              <div className="flex justify-between gap-2 font-medium"><span>{l.note || t(l.kind === 'fuel' ? 'reports.lines.fuel' : 'reports.lines.expense')}</span><span className="shrink-0">{sum(l.amount, l.currency)}</span></div>
              <p className="text-amber-900 dark:text-amber-200">{(l.flags ?? []).join('; ')}</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => { update((d) => ({ ...d, lines: d.lines.map((x) => (x.key === l.key ? { ...x, confirmed: true } : x)) })) }} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-control border border-line bg-surface font-medium"><Check className="size-4" aria-hidden="true" />{t('reports.driver.confirm')}</button>
                <button type="button" aria-label={t('common.edit')} title={t('common.edit')} onClick={() => { go('edit', { key: l.key }) }} className="grid min-h-11 w-12 place-items-center rounded-control border border-line bg-surface"><Pencil className="size-4" aria-hidden="true" /></button>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      <HeaderSummary header={report.sheet_header ?? {}} />
      {data.fields.map((f) => <FieldInput key={f.code} field={f} value={draft.values[f.code]} onChange={(v) => { update((d) => ({ ...d, values: { ...d.values, [f.code]: v } }), { typing: true }) }} />)}
      <div className="mt-auto space-y-2 pt-2">
        {state.waiting === 'submit' ? <Banner kind="info">{t('reports.driver.queuedSubmit')}</Banner> : null}
        {canFinish ? <Primary onClick={() => { go('finish') }}>{t('driver.actions.complete')}</Primary> : (
          <Primary disabled={!ready || state.submitting || state.waiting === 'submit'} onClick={() => { void state.submit() }}>{state.submitting ? t('common.saving') : t('driver.money.submit')}</Primary>
        )}
        {!canFinish && !ready ? <p className="text-center text-sm text-muted">{t(!over ? 'driver.money.afterTrip' : missing ? 'reports.driver.requiredHint' : 'driver.money.fillHint')}</p> : null}
      </div>
    </div>
  )
}
