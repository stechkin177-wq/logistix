import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { Badge } from '../../shared/ui/Badge'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateTime } from '../../shared/ui/DateTime'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FormBanner } from '../../shared/ui/FormBanner'
import { FileStack, Plus, Trash2 } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useCreateTemplate, useDeleteTemplate, useTemplates } from './hooks'
import { DOCUMENT_KINDS, TEMPLATE_LANGUAGES, type DocTemplate, type DocumentKind } from './types'

const BASE = '/settings/document-templates'
export const templatePath = (id: number) => `${BASE}/${String(id)}`

/** «Новый шаблон»: вид, язык, название; сервер создаёт его из стартового HTML вида, дальше - редактор. */
function NewTemplateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const create = useCreateTemplate()
  const [kind, setKind] = useState<DocumentKind>('contract')
  const [language, setLanguage] = useState('ru')
  const [name, setName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [error, setError] = useState('')
  const value = nameTouched ? name : t(`documents.kind.${kind}`)
  const submit = () => {
    if (!value.trim()) {
      setError(t('documents.templates.nameRequired'))
      return
    }
    setError('')
    create.mutate(
      { kind, language, name: value.trim() },
      {
        onSuccess: (tpl) => { void navigate(templatePath(tpl.id)) },
        onError: (e) => { setError(errorMessage(e, t)) },
      },
    )
  }
  return (
    <Dialog
      open
      title={t('documents.templates.newTitle')}
      onClose={onClose}
      busy={create.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={create.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission="documents.create" variant="primary" disabled={create.isPending} onClick={submit}>
            {t('documents.templates.create')}
          </WriteButton>
        </>
      }
    >
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <FormBanner message={error || undefined} />
        <Select
          label={t('documents.editor.kind')}
          value={kind}
          data-autofocus
          options={DOCUMENT_KINDS.map((k) => ({ value: k, label: t(`documents.kind.${k}`) }))}
          onChange={(v) => { setKind(v as DocumentKind) }}
        />
        <Select
          label={t('documents.templates.language')}
          value={language}
          options={TEMPLATE_LANGUAGES.map((l) => ({ value: l, label: t(`documents.language.${l}`) }))}
          onChange={setLanguage}
        />
        <TextField
          label={t('documents.templates.name')}
          required
          maxLength={255}
          value={value}
          onChange={(e) => { setNameTouched(true); setName(e.target.value) }}
        />
        <p className="text-xs text-muted">{t('documents.templates.newHint')}</p>
      </form>
    </Dialog>
  )
}

/** Настройки -> Шаблоны документов: список HTML-шаблонов, создание, переход в редактор, удаление. */
export function TemplatesPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const list = useTemplates()
  const remove = useDeleteTemplate()
  const [creating, setCreating] = useState(false)
  const [removing, setRemoving] = useState<DocTemplate | null>(null)

  const columns: Column<DocTemplate>[] = [
    {
      key: 'name',
      header: t('documents.templates.name'),
      cell: (r) => (
        <Link to={templatePath(r.id)} className="font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={(e) => { e.stopPropagation() }}>
          {r.name}
        </Link>
      ),
    },
    { key: 'kind', header: t('documents.templates.kind'), cell: (r) => t(`documents.kind.${r.kind}`) },
    { key: 'language', header: t('documents.templates.language'), cell: (r) => t(`documents.language.${r.language}`, { defaultValue: r.language }) },
    {
      key: 'default',
      header: t('documents.templates.default'),
      cell: (r) => (r.is_active ? <Badge tone="success">{t('documents.templates.defaultBadge')}</Badge> : null),
    },
    { key: 'seals', header: t('documents.templates.seals'), align: 'right', cell: (r) => r.seals_count ?? 0 },
    { key: 'updated', header: t('documents.templates.updated'), cell: (r) => <DateTime value={r.updated_at} /> },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      headerLabel: t('common.actions'),
      cell: (r) => (
        <div className="flex justify-end">
          <WriteButton
            permission="documents.delete"
            variant="dangerGhost"
            icon={Trash2}
            className="size-8 p-0!"
            aria-label={t('documents.templates.deleteNamed', { name: r.name })}
            onClick={(e) => { e.stopPropagation(); setRemoving(r) }}
          />
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-3">
      <PageHeader
        icon={FileStack}
        title={t('nav.doctemplates')}
        hint="doctemplates"
        actions={
          <WriteButton permission="documents.create" variant="primary" icon={Plus} onClick={() => { setCreating(true) }}>
            {t('documents.templates.new')}
          </WriteButton>
        }
      />
      <DataTable
        caption={t('nav.doctemplates')}
        columns={columns}
        rows={list.data}
        rowKey={(r) => r.id}
        loading={list.isPending}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => { void list.refetch() }}
        onRowClick={(r) => { void navigate(templatePath(r.id)) }}
        empty={<EmptyState title={t('documents.templates.empty')} />}
      />
      {creating ? <NewTemplateDialog onClose={() => { setCreating(false) }} /> : null}
      <ConfirmDialog
        open={removing !== null}
        title={t('documents.templates.deleteTitle')}
        message={t('documents.templates.deleteMessage', { name: removing?.name ?? '' })}
        confirmLabel={t('common.delete')}
        danger
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setRemoving(null); remove.reset() }}
        onConfirm={() => { if (removing) remove.mutate(removing.id, { onSuccess: () => { setRemoving(null) } }) }}
      />
    </div>
  )
}
