import { useTranslation } from 'react-i18next'
import { useFormat } from '../../shared/format/useFormat'
import type { OtherCurrency } from './types'

/** Суммы в валютах, для которых нет курса: в итог не вошли, поэтому показываются отдельно. */
export function OtherCurrencies({ rows }: { rows: OtherCurrency[] | undefined }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  if (!rows || rows.length === 0) return null
  return (
    <div className="border-t border-line pt-1 text-xs" data-testid="other-currencies">
      <p className="text-muted">{t('pocket.summary.noRate')}</p>
      {rows.map((r) => (
        <p key={r.currency} className="flex justify-between gap-2">
          <span>{r.currency}</span>
          <span className="flex gap-2">
            {Number(r.income) > 0 ? <b>+ {money(r.income, r.currency)}</b> : null}
            {Number(r.expenses) > 0 ? <b className="text-red-700">- {money(r.expenses, r.currency)}</b> : null}
          </span>
        </p>
      ))}
    </div>
  )
}
