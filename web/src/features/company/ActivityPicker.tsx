import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Activity } from './activity'

/** «Чем занимается компания»: карточки-переключатели. Один вид в регистрации, настройках и на платформе. */
export function ActivityPicker({
  options, value, onChange, disabled = false, legend, hideLegend = false,
}: { options: Activity[]; value: Activity | ''; onChange: (value: Activity) => void; disabled?: boolean; legend?: string; hideLegend?: boolean }) {
  const { t } = useTranslation()
  const name = useId()
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className={hideLegend ? 'sr-only' : 'mb-2 text-sm font-semibold'}>{legend ?? t('activity.title')}</legend>
      {options.map((code) => (
        <label
          key={code}
          className={`flex items-start gap-3 rounded-control border px-3 py-2.5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 ${
            value === code ? 'border-brand-600 bg-brand-50 dark:bg-white/10' : 'border-line'
          } ${disabled ? 'opacity-70' : 'cursor-pointer hover:border-brand-500'}`}
        >
          <input type="radio" name={name} value={code} checked={value === code} onChange={() => { onChange(code) }} className="mt-0.5 size-4 shrink-0 accent-brand-600" />
          <span className="min-w-0">
            <span className="block text-sm font-medium">{t(`activity.${code}.name`)}</span>
            <span className="block text-xs text-muted">{t(`activity.${code}.hint`)}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
