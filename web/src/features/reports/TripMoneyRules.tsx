import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../../shared/ui/IconButton'
import { Plus, X } from '../../shared/ui/icons'
import type { RatingSettings } from './types'

type Country = NonNullable<RatingSettings['countries']>[number]
const MONEY = ['KZT', 'RUB', 'CNY', 'USD', 'EUR', 'BYN']
const FIELD = 'h-10 min-w-0 rounded-control border border-line bg-surface px-2.5 text-sm outline-brand-500 disabled:opacity-60'

/** Страны рейсов с нормой командировочных и кнопки быстрой записи расхода. Каждое изменение сохраняется сразу. */
export function TripMoneyRules({ settings, disabled, onSave }: { settings: RatingSettings; disabled: boolean; onSave: (body: Partial<RatingSettings>) => void }) {
  const { t, i18n } = useTranslation()
  const countries = settings.countries ?? []
  const words = settings.main_expenses ?? []
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [word, setWord] = useState('')
  const [code, setCode] = useState('')
  const names = new Intl.DisplayNames([i18n.language, 'ru'], { type: 'region' })
  const more = ['KZ', 'RU', 'BY', 'CN', 'KG', 'UZ', 'TJ', 'TM', 'MN', 'GE', 'AM', 'AZ', 'TR', 'PL', 'LT', 'LV', 'DE'].filter((c) => !countries.some((x) => x.code === c))
  const change = (at: number, patch: Partial<Country>) => { onSave({ countries: countries.map((c, i) => (i === at ? { ...c, ...patch } : c)) }) }
  const saveAmount = (at: number, c: Country) => {
    const typed = amounts[c.code]
    if (typed !== undefined && typed !== c.amount) change(at, { amount: typed.replace(',', '.') || '0' })
    setAmounts((now) => Object.fromEntries(Object.entries(now).filter(([k]) => k !== c.code)))
  }
  const addWord = () => { const v = word.trim(); if (v && !words.some((w) => w.toLowerCase() === v.toLowerCase())) onSave({ main_expenses: [...words, v] }); setWord('') }
  return (
    <div className="space-y-4 border-t border-line pt-3">
      <section data-testid="country-rules">
        <h3 className="text-sm font-semibold">{t('reports.trip.norms')}</h3>
        <p className="text-xs text-muted">{t('reports.trip.normsHint')}</p>
        <ul className="mt-2 max-w-lg space-y-2">
          {countries.map((c, i) => (
            <li key={c.code} className="grid grid-cols-[minmax(0,1fr)_6rem_5.5rem_2.5rem] items-center gap-2 text-sm">
              <span className="truncate">{c.name}</span>
              <input inputMode="decimal" aria-label={`${t('reports.trip.norm')}: ${c.name}`} disabled={disabled} className={`${FIELD} text-right`} value={amounts[c.code] ?? c.amount}
                onChange={(e) => { setAmounts({ ...amounts, [c.code]: e.target.value.replace(/[^\d.,]/g, '') }) }} onBlur={() => { saveAmount(i, c) }} />
              <select aria-label={`${t('reports.lines.currency')}: ${c.name}`} disabled={disabled} className={FIELD} value={c.currency} onChange={(e) => { change(i, { currency: e.target.value }) }}>
                {[...new Set([...MONEY, c.currency])].map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <IconButton icon={X} label={`${t('common.delete')}: ${c.name}`} disabled={disabled || countries.length < 2} onClick={() => { onSave({ countries: countries.filter((x) => x.code !== c.code) }) }} />
            </li>
          ))}
        </ul>
        {more.length > 0 ? (
          <div className="mt-2 flex max-w-lg gap-2">
            <select aria-label={t('reports.trip.countryName')} disabled={disabled} className={`${FIELD} flex-1`} value={code} onChange={(e) => { setCode(e.target.value) }}>
              <option value="">{t('reports.trip.countryName')}</option>
              {more.map((c) => <option key={c} value={c}>{names.of(c)}</option>)}
            </select>
            <IconButton icon={Plus} label={`${t('common.add')}: ${t('reports.trip.countryName')}`} disabled={disabled || !code} onClick={() => { onSave({ countries: [...countries, { code, name: names.of(code) ?? code, amount: '0', currency: 'KZT' }] }); setCode('') }} />
          </div>
        ) : null}
      </section>
      <section data-testid="expense-words">
        <h3 className="text-sm font-semibold">{t('reports.trip.mainTitle')}</h3>
        <p className="text-xs text-muted">{t('reports.trip.mainHint')}</p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {words.map((w) => (
            <li key={w} className="flex items-center rounded-full border border-line pl-3 text-sm">{w}
              <button type="button" title={t('common.delete')} aria-label={`${t('common.delete')}: ${w}`} disabled={disabled} className="flex size-9 cursor-pointer items-center justify-center text-muted hover:text-ink" onClick={() => { onSave({ main_expenses: words.filter((x) => x !== w) }) }}><X size={14} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
        <form className="mt-2 flex max-w-lg gap-2" onSubmit={(e) => { e.preventDefault(); addWord() }}>
          <input aria-label={t('reports.trip.addWord')} placeholder={t('reports.trip.addWord')} maxLength={60} disabled={disabled} className={`${FIELD} flex-1`} value={word} onChange={(e) => { setWord(e.target.value) }} />
          <IconButton type="submit" icon={Plus} label={`${t('common.add')}: ${t('reports.trip.addWord')}`} disabled={disabled || !word.trim()} />
        </form>
      </section>
    </div>
  )
}
