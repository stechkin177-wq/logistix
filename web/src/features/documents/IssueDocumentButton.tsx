import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Button, type ButtonProps } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Dialog } from '../../shared/ui/Dialog'
import { Select } from '../../shared/ui/Select'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useTranslation } from 'react-i18next'
import { getTemplate, listTemplates } from './api'
import { useIssueDocument } from './hooks'
import { IssuedDialog } from './IssuedDialog'
import type { DocTemplate, DocTemplateDetail, DocumentKind, IssuedDocument, IssuePayload, IssueSource, Seal } from './types'

/** Модуль-владелец вида документа: акт и счёт на оплату принадлежат finance, остальные виды - logistics. */
const KIND_MODULE: Record<DocumentKind, string> = {
  contract: 'logistics',
  order_request: 'logistics',
  carrier_order: 'logistics',
  cmr: 'logistics',
  letter: 'logistics',
  act: 'finance',
  invoice_print: 'finance',
  reconcile_act: 'finance',
}

interface Props extends Pick<ButtonProps, 'variant'> {
  kind: DocumentKind
  /** Ровно один источник: клиент, заказ, рейс или счёт. */
  source: IssueSource
  /** Текст кнопки (название документа). */
  label: string
  /** Модуль-поставщик субъекта (drivers, fleet): вместо модуля-владельца вида. */
  module?: string
  /** Пока источник не выбран или параметры неполны, кнопка отключена. */
  disabled?: boolean
}

interface Choice {
  templates: DocTemplate[]
  templateId: number
  seals: Seal[]
}

/** Диалог перед выдачей: какой шаблон (если их несколько) и какие печати поставить. */
function IssueOptionsDialog({
  label, choice, busy, onCancel, onIssue,
}: {
  label: string
  choice: Choice
  busy: boolean
  onCancel: () => void
  onIssue: (extra: Pick<IssuePayload, 'template' | 'seals'>) => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [templateId, setTemplateId] = useState(choice.templateId)
  const [seals, setSeals] = useState<Seal[]>(choice.seals)
  const [checked, setChecked] = useState<number[]>(choice.seals.filter((s) => s.enabled_default).map((s) => s.id))
  const [loading, setLoading] = useState(false)
  const several = choice.templates.length > 1

  const pick = (id: number) => {
    setTemplateId(id)
    setLoading(true)
    qc.query({ queryKey: ['documents', 'template', id], queryFn: ({ signal }) => getTemplate(id, signal), retry: false })
      .then((tpl: DocTemplateDetail) => {
        setSeals(tpl.seals)
        setChecked(tpl.seals.filter((s) => s.enabled_default).map((s) => s.id))
      }, () => { setSeals([]); setChecked([]) })
      .finally(() => { setLoading(false) })
  }

  return (
    <Dialog
      open
      title={t('documents.issue.title', { name: label })}
      onClose={onCancel}
      busy={busy}
      footer={
        <>
          <Button onClick={onCancel} disabled={busy}>{t('common.cancel')}</Button>
          <WriteButton
            permission="documents.create"
            variant="primary"
            disabled={busy || loading}
            onClick={() => { onIssue({ ...(several ? { template: templateId } : {}), seals: checked }) }}
          >
            {t('documents.issue.submit')}
          </WriteButton>
        </>
      }
    >
      <div className="space-y-3">
        {several ? (
          <Select
            label={t('documents.issue.template')}
            value={String(templateId)}
            data-autofocus
            options={choice.templates.map((x) => ({
              value: String(x.id),
              label: `${x.name} · ${t(`documents.language.${x.language}`, { defaultValue: x.language })}${x.is_active ? ` · ${t('documents.templates.defaultBadge')}` : ''}`,
            }))}
            onChange={(v) => { pick(Number(v)) }}
          />
        ) : null}
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t('documents.issue.seals')}</legend>
          {seals.length === 0 ? <p className="text-sm text-muted">{t('documents.issue.noSeals')}</p> : null}
          {seals.map((s) => (
            <div key={s.id}>
              <Checkbox
                variant="check"
                label={s.name}
                checked={checked.includes(s.id)}
                onChange={(e) => { setChecked(e.target.checked ? [...checked, s.id] : checked.filter((x) => x !== s.id)) }}
              />
            </div>
          ))}
        </fieldset>
      </div>
    </Dialog>
  )
}

/**
 * Кнопка «выдать документ». Если шаблонов этого вида несколько или у шаблона есть печати - сначала диалог выбора,
 * иначе сразу POST issued/. Затем диалог со скачиванием. Скрыта без модуля documents или модуля-владельца вида
 * (logistics/finance), отключена без documents.create.
 */
export function IssueDocumentButton({ kind, source, label, variant, module, disabled }: Props) {
  const { t } = useTranslation()
  const { hasModule } = useSession()
  const qc = useQueryClient()
  const issue = useIssueDocument()
  const busy = useRef(false)
  const [choice, setChoice] = useState<Choice | null>(null)
  const [result, setResult] = useState<{ doc: IssuedDocument | null; error?: string } | null>(null)

  if (!hasModule('documents') || !hasModule(module ?? KIND_MODULE[kind])) return null

  /** Шаблоны вида и печати шаблона по умолчанию; null - выбирать нечего (или нет доступа к списку): выдаём сразу. */
  const prepare = async (): Promise<Choice | null> => {
    try {
      const all = await qc.query({ queryKey: ['documents', 'templates'], queryFn: ({ signal }) => listTemplates(signal), retry: false, staleTime: 60_000 })
      const templates = all.filter((x) => x.kind === kind)
      const def = templates.find((x) => x.is_active) ?? templates[0]
      if (!def) return null
      const tpl = await qc.query({ queryKey: ['documents', 'template', def.id], queryFn: ({ signal }) => getTemplate(def.id, signal), retry: false })
      if (templates.length <= 1 && tpl.seals.length === 0) return null
      return { templates, templateId: def.id, seals: tpl.seals }
    } catch {
      return null
    }
  }

  const send = (extra: Pick<IssuePayload, 'template' | 'seals'> = {}) => {
    issue.mutate(
      { kind, ...source, ...extra },
      {
        onSuccess: (doc) => { setChoice(null); setResult({ doc }) },
        onError: (error) => { setChoice(null); setResult({ doc: null, error: errorMessage(error, t) }) },
        onSettled: () => { busy.current = false },
      },
    )
  }

  const run = async () => {
    if (busy.current) return // второй клик, пока идёт запрос, документ не создаёт
    busy.current = true
    const options = await prepare()
    if (options) {
      busy.current = false
      setChoice(options)
      return
    }
    send()
  }

  return (
    <>
      <WriteButton permission="documents.create" variant={variant} disabled={issue.isPending || disabled} onClick={() => { void run() }}>
        {label}
      </WriteButton>
      {choice ? (
        <IssueOptionsDialog
          label={label}
          choice={choice}
          busy={issue.isPending}
          onCancel={() => { setChoice(null) }}
          onIssue={(extra) => {
            if (busy.current) return
            busy.current = true
            send(extra)
          }}
        />
      ) : null}
      {result ? <IssuedDialog doc={result.doc} error={result.error} onClose={() => { setResult(null); issue.reset() }} /> : null}
    </>
  )
}
