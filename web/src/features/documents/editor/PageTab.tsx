import { useTranslation } from 'react-i18next'
import { Select } from '../../../shared/ui/Select'
import { TextField } from '../../../shared/ui/TextField'
import { PAGE_SIZES, TEMPLATE_LANGUAGES, type PageSettings, type PageSize, type TemplateDraft } from '../types'

export function Switch({ label, hint, checked, onChange, disabled }: {
  label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean
}) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(e) => { onChange(e.target.checked) }}
        />
        <span aria-hidden="true" className="h-5 w-9 rounded-full bg-slate-300 transition-colors peer-checked:bg-brand-600 peer-focus-visible:outline-2 peer-focus-visible:outline-brand-500 peer-disabled:opacity-50 dark:bg-slate-600" />
        <span aria-hidden="true" className="absolute left-0.5 top-0.5 size-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
      </span>
      <span>
        <span className="block">{label}</span>
        {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
      </span>
    </label>
  )
}

const MARGINS = ['margin_top_mm', 'margin_right_mm', 'margin_bottom_mm', 'margin_left_mm'] as const

/** Вкладка «Страница»: формат, ориентация, поля в мм, язык и «шаблон по умолчанию». */
export function PageTab({
  draft, onPage, onChange, readOnly,
}: {
  draft: TemplateDraft
  onPage: (page: PageSettings) => void
  onChange: (patch: Partial<TemplateDraft>) => void
  readOnly: boolean
}) {
  const { t } = useTranslation()
  const page = draft.page
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label={t('documents.editor.pageSize')}
          value={page.size}
          disabled={readOnly}
          options={PAGE_SIZES.map((s) => ({ value: s, label: s }))}
          onChange={(v) => { onPage({ ...page, size: v as PageSize }) }}
        />
        <div className="pt-6">
          <Switch label={t('documents.editor.landscape')} checked={page.landscape} disabled={readOnly} onChange={(v) => { onPage({ ...page, landscape: v }) }} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {MARGINS.map((key) => (
          <TextField
            key={key}
            type="number"
            min={0}
            max={100}
            step={1}
            label={t(`documents.editor.${key}`)}
            value={String(page[key])}
            disabled={readOnly}
            onChange={(e) => {
              const n = Number(e.target.value)
              onPage({ ...page, [key]: Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0 })
            }}
          />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label={t('documents.templates.language')}
          value={draft.language}
          disabled={readOnly}
          options={TEMPLATE_LANGUAGES.map((l) => ({ value: l, label: t(`documents.language.${l}`) }))}
          onChange={(v) => { onChange({ language: v }) }}
        />
      </div>
      <Switch
        label={t('documents.editor.isDefault')}
        hint={t('documents.editor.isDefaultHint')}
        checked={draft.is_active}
        disabled={readOnly}
        onChange={(v) => { onChange({ is_active: v }) }}
      />
    </div>
  )
}
