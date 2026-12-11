import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useHandbookValues } from '../../shared/handbooks/useHandbook'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardBody, CardHeader } from '../../shared/ui/Card'
import { pushToast } from '../../shared/ui/toast'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useDeleteServiceTemplate, useSaveServiceTemplate, useServiceTemplates } from '../orders/hooks'
import type { ServiceTemplate } from '../orders/types'
import { FieldsDialog, type FieldDef } from './FieldsDialog'
import { Plus } from '../../shared/ui/icons'
import { DeleteButton, EditButton } from '../../shared/ui/IconButton'

const opt = (values: { id: number; name: string; code?: string }[]) => values.map((v) => ({ value: String(v.id), label: v.name }))
const idOrNull = (v: string | undefined) => (v ? Number(v) : null)

/** Шаблоны услуг заказа: готовые категория, единица, НДС и валюта для быстрого добавления услуги. */
export function ServiceTemplatesSection() {
  const { t } = useTranslation()
  const list = useServiceTemplates(false)
  const save = useSaveServiceTemplate()
  const remove = useDeleteServiceTemplate()
  const categories = useHandbookValues('service_category', { activeOnly: true })
  const subcategories = useHandbookValues('service_subcategory', { activeOnly: true })
  const units = useHandbookValues('service_unit', { activeOnly: true })
  const vat = useHandbookValues('vat_rate', { activeOnly: true })
  const currencies = useHandbookValues('currency', { activeOnly: true })
  const [editing, setEditing] = useState<ServiceTemplate | 'new' | null>(null)
  const nameOf = (all: { id: number; name: string }[], id: number | null) => all.find((v) => v.id === id)?.name

  const fields = (tpl: ServiceTemplate | null): FieldDef[] => [
    { key: 'name', label: t('finance.serviceTemplates.name'), required: true, initial: tpl?.name ?? '' },
    { key: 'category', label: t('orders.lineCategory'), type: 'select', options: opt(categories.values), initial: tpl?.category ? String(tpl.category) : '' },
    { key: 'subcategory', label: t('orders.lineSubcategory'), type: 'select', options: opt(subcategories.values), initial: tpl?.subcategory ? String(tpl.subcategory) : '' },
    { key: 'unit', label: t('orders.lineUnit'), type: 'select', options: opt(units.values), initial: tpl?.unit ? String(tpl.unit) : '' },
    { key: 'vat_rate', label: t('orders.lineVat'), type: 'select', options: opt(vat.values), initial: tpl?.vat_rate ? String(tpl.vat_rate) : '' },
    { key: 'currency', label: t('orders.lineCurrency'), type: 'select', options: currencies.values.map((v) => ({ value: String(v.id), label: v.code || v.name })), initial: tpl?.currency ? String(tpl.currency) : '' },
  ]

  return (
    <Card aria-labelledby="service-templates-title">
      <CardHeader
        title={<span id="service-templates-title">{t('finance.serviceTemplates.title')}</span>}
        actions={<WriteButton permission="finance.create" icon={Plus} onClick={() => { setEditing('new') }}>{t('finance.serviceTemplates.add')}</WriteButton>}
      />
      <CardBody className="space-y-2">
        <p className="text-sm text-muted">{t('finance.serviceTemplates.hint')}</p>
        {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
        {list.data && list.data.length === 0 ? <p className="text-sm text-muted">{t('finance.serviceTemplates.empty')}</p> : null}
        <ul className="divide-y divide-line text-sm">
          {(list.data ?? []).map((tpl) => (
            <li key={tpl.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{tpl.name}</span>{' '}
                {nameOf(categories.all, tpl.category) ? <Badge>{nameOf(categories.all, tpl.category)}</Badge> : null}
                {!tpl.is_active ? <Badge tone="warning">{t('common.inactive')}</Badge> : null}
              </span>
              <span className="flex gap-1">
                <EditButton permission="finance.update" label={t('common.edit')} onClick={() => { setEditing(tpl) }} />
                <DeleteButton permission="finance.delete" label={t('common.delete')} onClick={() => { remove.mutate(tpl.id, { onSuccess: () => { pushToast('success', t('toasts.finance.templateDeleted')) } }) }} disabled={remove.isPending} />
                <Button variant="ghost" disabled={save.isPending} onClick={() => { save.mutate({ id: tpl.id, body: { is_active: !tpl.is_active } }, { onSuccess: () => { pushToast('success', t('toasts.finance.templateSaved')) } }) }}>
                  {tpl.is_active ? t('finance.serviceTemplates.deactivate') : t('finance.serviceTemplates.activate')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </CardBody>
      {editing ? (
        <FieldsDialog
          title={editing === 'new' ? t('finance.serviceTemplates.add') : t('finance.serviceTemplates.edit')}
          fields={fields(editing === 'new' ? null : editing)}
          submitLabel={t('common.save')}
          permission={editing === 'new' ? 'finance.create' : 'finance.update'}
          onClose={() => { setEditing(null) }}
          onSubmit={(v) =>
            save
              .mutateAsync({
                id: editing === 'new' ? null : editing.id,
                body: {
                  name: v.name?.trim(), category: idOrNull(v.category), subcategory: idOrNull(v.subcategory), unit: idOrNull(v.unit),
                  vat_rate: idOrNull(v.vat_rate), currency: idOrNull(v.currency),
                },
              })
              .then((saved) => { pushToast('success', t(editing === 'new' ? 'toasts.finance.templateCreated' : 'toasts.finance.templateSaved')); return saved })
          }
        />
      ) : null}
    </Card>
  )
}
