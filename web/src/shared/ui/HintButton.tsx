import { useTranslation } from 'react-i18next'
import { toggleHint, useHintAvailable, useHintOpen } from './hintStore'
import { CircleHelp } from './icons'

/** Значок «?» в верхней строке: показывает и прячет подсказку к текущему разделу. */
export function HintButton() {
  const { t } = useTranslation()
  const available = useHintAvailable()
  const open = useHintOpen()
  if (!available) return null
  return (
    <button
      type="button"
      onClick={toggleHint}
      aria-expanded={open}
      aria-label={t('nav.sectionHint')}
      title={t('nav.sectionHint')}
      className={`grid size-9 max-md:size-10 place-items-center rounded-control transition-colors hover:bg-surface-2 ${open ? 'text-brand-600 dark:text-brand-300' : 'text-ink'}`}
    >
      <CircleHelp className="size-5" aria-hidden="true" />
    </button>
  )
}
