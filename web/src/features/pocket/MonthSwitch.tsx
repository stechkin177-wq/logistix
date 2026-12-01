import { useTranslation } from 'react-i18next'
import { Button } from '../../shared/ui/Button'
import { ChevronLeft, ChevronRight } from '../../shared/ui/icons'
import { currentMonth, shiftMonth } from './usePocket'

const MONTHS_RU = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']

/** Переключатель месяца: назад/вперёд, вперёд дальше текущего месяца недоступен. */
export function MonthSwitch({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const { t, i18n } = useTranslation()
  const [y, m] = month.split('-').map(Number) as [number, number]
  const label = i18n.language === 'kk'
    ? new Intl.DateTimeFormat('kk', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1))
    : `${MONTHS_RU[m - 1] ?? ''} ${String(y)}`
  return (
    <div className="flex items-center justify-between gap-2">
      <Button aria-label={t('pocket.prevMonth')} icon={ChevronLeft} onClick={() => { onChange(shiftMonth(month, -1)) }} />
      <span className="text-sm font-semibold capitalize" data-testid="month-label">{label}</span>
      <Button aria-label={t('pocket.nextMonth')} icon={ChevronRight} disabled={month >= currentMonth()} onClick={() => { onChange(shiftMonth(month, 1)) }} />
    </div>
  )
}
