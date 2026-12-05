import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '../../../shared/ui/Badge'
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, ListChecks, Plus } from '../../../shared/ui/icons'
import type { Checklist } from '../types'

/** «Что должно быть в документе»: пункты по виду документа, «дописать» вставляет недостающее значение. */
export function ChecklistPanel({
  checklist, onInsert, readOnly,
}: {
  checklist: Checklist | undefined
  onInsert: (text: string) => void
  readOnly: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const missing = checklist ? checklist.total - checklist.ok_count : 0
  return (
    <section className="rounded-card border border-line bg-surface-2/60">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="doc-checklist"
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm"
        onClick={() => { setOpen(!open) }}
      >
        <ListChecks className="size-4 text-brand-600" aria-hidden="true" />
        <span className="flex-1">{t('documents.editor.checklist')}</span>
        {checklist && checklist.total > 0 ? (
          missing === 0
            ? <Badge tone="success">{t('documents.editor.checklistOk')}</Badge>
            : <Badge tone="warning">{t('documents.editor.checklistMissing', { count: missing })}</Badge>
        ) : null}
        {open ? <ChevronDown className="size-4 text-muted" aria-hidden="true" /> : <ChevronRight className="size-4 text-muted" aria-hidden="true" />}
      </button>
      {open ? (
        <ul id="doc-checklist" className="space-y-2 px-3 pb-3">
          {!checklist ? <li className="text-sm text-muted">{t('common.loading')}</li> : null}
          {checklist?.items.length === 0 ? <li className="text-sm text-muted">{t('documents.editor.checklistEmpty')}</li> : null}
          {checklist?.items.map((item) => (
            <li key={item.key} className="flex items-start gap-2">
              {item.ok
                ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label={t('documents.editor.checklistPresent')} />
                : <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-label={t('documents.editor.checklistAbsent')} />}
              <span className="min-w-0 flex-1">
                <span className="block text-sm">{item.title}</span>
                {item.hint ? <span className="block text-xs text-muted">{item.hint}</span> : null}
              </span>
              {!item.ok && item.insert && !readOnly ? (
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs hover:bg-surface"
                  aria-label={t('documents.editor.checklistInsertNamed', { name: item.title })}
                  onClick={() => { if (item.insert) onInsert(item.insert) }}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  {t('documents.editor.checklistInsert')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
