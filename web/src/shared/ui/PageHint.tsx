import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { registerHint, toggleHint, useHintOpen } from './hintStore'
import { Info, X } from './icons'

/**
 * Подсказка к разделу: значок, короткий заголовок и текст «что это и как работает».
 * Спрятана; открывается значком «?» в верхней строке (HintButton), закрывается им же или крестиком.
 */
export function PageHint({ hint }: { hint: string }) {
  const { t } = useTranslation()
  const open = useHintOpen()
  useEffect(() => registerHint(), [])
  if (!open) return null
  return (
    <aside className="flex items-start gap-3 rounded-card border border-brand-200/70 bg-brand-50/60 px-3 py-2.5 dark:border-line dark:bg-white/5">
      <Info className="mt-0.5 size-4 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden="true" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-ink">{t(`hints.${hint}.title`)}</p>
        <p className="text-muted">{t(`hints.${hint}.text`)}</p>
      </div>
      <button type="button" onClick={toggleHint} aria-label={t('common.close')} className="-m-1 rounded p-1 text-muted hover:text-ink">
        <X className="size-4" aria-hidden="true" />
      </button>
    </aside>
  )
}
