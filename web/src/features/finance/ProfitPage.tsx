import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Card } from '../../shared/ui/Card'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { Wallet } from '../../shared/ui/icons'
import { HaulBadge } from '../company/HaulBadge'
import { PeriodPicker } from '../dashboard/PeriodPicker'
import { OldProfit } from './OldProfit'
import { NoFx, ProfitSummary, SalaryTwice } from './ProfitSummary'
import { dmy, useProfit, useProfitTitles, useShortMoney, type FullProfit, type ProfitRow } from './profit'

const dm = (iso: string, years: boolean) => (years ? dmy(iso) : dmy(iso).slice(0, 5))
const sum = (list: string[]) => list.reduce((a, v) => a + Math.round(Number(v) * 100), 0) / 100

function Line({ date, title, note, value, formula }: { date: string; title: ReactNode; note: ReactNode; value: string; formula?: string }) {
  return (
    <li className="flex items-start gap-3 py-2.5 text-sm">
      <span className="min-w-10 shrink-0 tabular-nums text-muted">{date}</span>
      <div className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">{title}</span>
        {note ? <span className="block text-xs text-muted [overflow-wrap:anywhere]">{note}</span> : null}
      </div>
      <div className="shrink-0 whitespace-nowrap text-right tabular-nums">
        <span className={value.startsWith('-') && formula ? 'font-medium text-red-600 dark:text-red-400' : 'font-medium'}>{value}</span>
        {formula ? <span className="block text-xs text-muted">{formula}</span> : null}
      </div>
    </li>
  )
}

function Block({ title, total, value, children }: { title: string; total: string; value: string; children: ReactNode }) {
  return (
    <Card aria-label={title} className="p-4">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="mt-2 divide-y divide-line border-y border-line">{children}</ul>
      <p className="flex justify-between gap-3 pt-3 text-sm font-semibold"><span>{total}</span><span className="tabular-nums">{value}</span></p>
    </Card>
  )
}

function Breakdown({ data, tripsTitle }: { data: FullProfit; tripsTitle: string }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const { rows = [], expenses = [], hidden } = data
  const years = data.period_from.slice(0, 4) !== data.period_to.slice(0, 4)
  const trips = sum([...rows.map((r) => r.profit), hidden?.profit ?? '0'])
  const formula = (r: { income: string; cost: string }) => (Number(r.cost) === 0 ? undefined : `${short(r.income)} − ${short(r.cost)}`)
  const note = (r: ProfitRow) => {
    const who = r.carrier || [r.plate, r.driver].filter(Boolean).join(' · ')
    return (
      <>
        {who}
        {r.kind === 'late' ? <span className="block">{t('finance.profit.late', { date: dmy(data.full_from) })}</span> : null}
        {r.kind === 'order' ? <span className="block">{t('finance.profit.noTripOrder')}</span> : null}
        {r.earlier ? <span className="block">{t('finance.profit.earlier', { value: short(r.earlier), date: dmy(data.full_from) })}</span> : null}
      </>
    )
  }
  const steps = [short(trips.toFixed(2)), ...(Number(data.other_costs) !== 0 ? [short(data.other_costs)] : [])].join(' − ')
  return (
    <>
      <Block title={tripsTitle} total={t('finance.profit.tripsTotal')} value={short(trips.toFixed(2))}>
        {rows.length === 0 && !hidden ? <li className="py-3 text-sm text-muted">{t('finance.profit.noTrips')}</li> : null}
        {rows.map((r) => (
          <Line
            key={`${r.kind}-${String(r.id)}`}
            date={r.date ? dm(r.date, years) : '—'}
            title={(
              <>
                <Link to={r.to_order ? `/orders/${String(r.id)}` : `/trips/${String(r.id)}?tab=finance`} className="name-link">{r.number}</Link>
                {r.haul === 'rest' ? null : <HaulBadge haul={r.haul} />}
                {r.preliminary ? <Badge tone="neutral">{t('finance.profit.preliminary')}</Badge> : null}
              </>
            )}
            note={note(r)}
            value={short(r.profit)}
            formula={formula(r)}
          />
        ))}
        {hidden ? <Line date="—" title={t('finance.profit.hidden', { count: hidden.count })} note={null} value={short(hidden.profit)} formula={formula(hidden)} /> : null}
      </Block>
      {expenses.length > 0 ? (
        <Block title={t('finance.profit.noTrip')} total={t('finance.profit.total')} value={`−${short(data.other_costs)}`}>
          {expenses.map((e, i) => (
            <Line
              key={`${String(e.id)}-${String(i)}`}
              date={dm(e.date, years)}
              title={e.category}
              note={[e.title === e.category ? '' : e.title, e.title.includes(e.plate) ? '' : e.plate, e.trip].filter(Boolean).join(' · ')}
              value={`−${short(e.value)}`}
            />
          ))}
        </Block>
      ) : null}
      {data.old ? (
        <Card className="flex items-start justify-between gap-3 p-4 text-sm">
          <span>{t('finance.profit.old', { date: dmy(data.old.to) })}<Link to="/finance?tab=operations" className="block text-xs text-brand-700 hover:underline dark:text-brand-300">{t('finance.profit.operations')}</Link></span>
          <span className="shrink-0 text-right font-medium tabular-nums">{short(data.old.profit)}<span className="block text-xs font-normal text-muted">{short(data.old.income)} − {short(data.old.cost)}</span></span>
        </Card>
      ) : null}
      <Card className="p-4">
        <div className="flex items-start justify-between gap-3 text-base font-semibold">
          <span>{t('dashboard.profit')}<span className="block text-xs font-normal text-muted">{data.old ? `${short(data.old.profit)} + ` : ''}{steps}</span></span>
          <span className={`shrink-0 whitespace-nowrap tabular-nums ${Number(data.profit) < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{short(data.profit, data.currency)}</span>
        </div>
        {data.preliminary > 0 ? <p className="mt-1 text-xs text-muted">{t('finance.profit.preliminaryTrips', { count: data.preliminary })}</p> : null}
        <NoFx sums={data.no_fx} />
        <SalaryTwice value={data.salary_twice} />
      </Card>
      <Waiting data={data} />
    </>
  )
}

/** Заказ завершён, а рейс нет: прибыль появится в месяце, когда рейс закроют. */
function Waiting({ data }: { data: FullProfit }) {
  const { t } = useTranslation()
  if (!data.waiting || data.waiting.count === 0) return null
  const { count, orders } = data.waiting
  return (
    <Banner kind="warning">
      {t('finance.profit.waiting', { count })}{' '}
      {orders.map((o, i) => (
        <span key={o.id}>{i > 0 ? ', ' : ''}<Link to={`/orders/${String(o.id)}`} className="name-link">{o.number}</Link></span>
      ))}
      {count > orders.length ? ` ${t('finance.profit.waitingMore', { count: count - orders.length })}` : null}
    </Banner>
  )
}

/** «Из чего сложилась» прибыль: рейсы периода и расходы без рейса, любую цифру можно открыть и проверить. */
export function ProfitPage() {
  const { t } = useTranslation()
  const query = useProfit(true)
  const data = query.data
  const titles = useProfitTitles(data?.period_from, data?.period_to)
  return (
    <div className="space-y-3">
      <PageHeader icon={Wallet} title={titles.profit} back={{ to: '/', label: t('nav.dashboard') }} />
      <div className="flex justify-end"><PeriodPicker labelAlways /></div>
      {query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : null}
      {query.isPending ? <Spinner label={t('common.loading')} /> : null}
      {data?.full ? <ProfitSummary data={data} /> : null}
      {data?.full ? <Breakdown data={data} tripsTitle={titles.trips} /> : null}
      {data && !data.full ? <OldProfit /> : null}
      {data && !data.full ? (
        <Card className="space-y-2 p-4 text-sm">
          <p>{t('finance.profit.before', { date: dmy(data.full_from) })}</p>
          <Link to="/finance?tab=operations" className="text-brand-700 hover:underline dark:text-brand-300">{t('finance.profit.operations')}</Link>
        </Card>
      ) : null}
    </div>
  )
}
