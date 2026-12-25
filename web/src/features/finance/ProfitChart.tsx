import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { useShortMoney } from './profit'

export interface ProfitMonths {
  currency: string | null
  months: { month: string; profit: string }[]
  /** Прибыль за те же дни прошлого месяца: с ней сравнивается текущий. */
  prev_same_days: { to: string; profit: string }
}

export const useProfitMonths = () => useQuery({
  queryKey: ['dashboard', 'profit-months'],
  queryFn: ({ signal }) => api.get<ProfitMonths>('/dashboard/profit-months/', undefined, { signal }),
  staleTime: 60_000,
})

const H = 56

/** Прибыль за полгода линией: последняя точка - текущий месяц. Шкала от нуля, убыток уходит ниже. */
export function ProfitChart({ data }: { data: ProfitMonths }) {
  const { t, i18n } = useTranslation()
  const short = useShortMoney()
  const values = data.months.map((m) => Number(m.profit))
  if (values.length < 2 || values.every((v) => v === 0)) return null
  const top = Math.max(0, ...values)
  const low = Math.min(0, ...values)
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 3 + ((top - v) / (top - low)) * (H - 6)] as const)
  const line = pts.map(([x, y], i) => {
    const prev = pts[i - 1]
    if (!prev) return `M${String(x)},${String(y)}`
    const mid = (prev[0] + x) / 2
    return `C${String(mid)},${String(prev[1])} ${String(mid)},${String(y)} ${String(x)},${String(y)}`
  }).join(' ')
  const last = pts[pts.length - 1] ?? [100, H]
  const name = (iso: string, month: 'short' | 'long') => new Intl.DateTimeFormat(i18n.language, { month, timeZone: 'UTC' }).format(new Date(`${iso}-01T00:00:00Z`)).replace('.', '').slice(0, month === 'short' ? 3 : undefined)
  const say = data.months.map((m) => `${name(m.month, 'long')}: ${short(m.profit, data.currency ?? undefined)}`)
  return (
    <figure role="img" aria-label={`${t('dashboard.hero.chart')}. ${say.join('; ')}`} className="mt-3 min-w-0">
      <div className="relative mr-1.5" style={{ height: H }}>
        <svg viewBox={`0 0 100 ${String(H)}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id="profit-area" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#5b93ff" stopOpacity=".5" /><stop offset="1" stopColor="#5b93ff" stopOpacity="0" /></linearGradient>
          </defs>
          <path d={`${line} L100,${String(H)} L0,${String(H)}Z`} fill="url(#profit-area)" />
          <path d={line} fill="none" stroke="#7fabff" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" style={{ left: '100%', top: last[1] }} aria-hidden="true" />
        <span className="absolute inset-0 flex" aria-hidden="true">
          {say.map((text) => <span key={text} title={text} className="flex-1" />)}
        </span>
      </div>
      <figcaption className="mt-1.5 flex justify-between text-xs text-slate-400" aria-hidden="true">
        {data.months.map((m) => <span key={m.month}>{name(m.month, 'short')}</span>)}
      </figcaption>
    </figure>
  )
}
