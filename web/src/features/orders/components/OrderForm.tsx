import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSession } from '../../../shared/auth/useSession'
import { changedOnly } from '../../../shared/forms/changes'
import { serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { useUsers, userLabel } from '../../../shared/users/useUsers'
import { Button } from '../../../shared/ui/Button'
import { Card, CardBody, CardHeader } from '../../../shared/ui/Card'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { Combobox } from '../../../shared/ui/Combobox'
import { MultiSelect } from '../../../shared/ui/MultiSelect'
import { Link } from 'react-router'
import { ExternalLink } from '../../../shared/ui/icons'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { Select } from '../../../shared/ui/Select'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { getParty } from '../../parties/api'
import { searchActiveClients, searchClients } from '../../clients/api'
import { api } from '../../../shared/api/client'
import { useQuery } from '@tanstack/react-query'
import {
  ORDER_KNOWN_PATH, emptyConsignment, initialOrderState, type ConsignmentForm, orderPayload, validateOrder, type OrderFormState,
} from '../orderForm'
import type { Order } from '../types'
import { ContractSelect } from '../../contracts/ContractSelect'
import { CargoFields, RouteFields } from './ConsignmentFields'
import { ChevronDown, Plus } from '../../../shared/ui/icons'
import { DateInput } from '../../../shared/ui/DateInput'
import { useLabels } from '../../labels/hooks'
import { LabelChip } from '../../labels/LabelChip'
import { useLegalEntities } from '../hooks'
import { DeleteButton } from '../../../shared/ui/IconButton'
import { Toggle } from '../../../shared/ui/Toggle'
import { LABEL_CLASS } from '../../../shared/ui/fieldStyles'

interface Props {
  mode: 'create' | 'edit'
  order: Order | null
  /** updated_at только что сохранённого заказа: форма перечитывает его целиком. */
  saved?: string
  submitting: boolean
  /** Ошибка мутации (ApiError) - раскладывается по полям формы. */
  error: unknown
  /** labels - метки нового заказа (ставятся отдельным запросом после создания). */
  onSubmit: (body: Record<string, unknown>, labels: number[]) => void
  /** Без onCancel кнопки «Отмена» нет (карточка заказа всегда в режиме правки). */
  onCancel?: () => void
  /** Кнопки действий вынесены наружу (в подвал окна): id формы для `form=` и сообщение «есть несохранённые данные». */
  formId?: string
  onDirtyChange?: (dirty: boolean) => void
  /** Клиент, подставленный заранее (новый заказ из карточки клиента). */
  initialClient?: { id: number; label: string } | null
}

/** Поля блока «Дополнительно»: по ним проверяется, есть ли в блоке ошибка. */
const EXTRA_FIELDS = [
  'client_ref', 'order_date', 'transport_condition', 'delivery_days', 'payment_delay_days',
  'payment_delay_condition', 'forwarder', 'extra_managers', 'labels',
]

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card aria-label={title}>
      <CardHeader title={title} />
      <CardBody className="space-y-3">{children}</CardBody>
    </Card>
  )
}

/**
 * Сворачиваемый блок «Дополнительно» с редкими полями. Раскрыт сам, если в нём есть заполненное значение
 * (правка заказа) или ошибка валидации; иначе свёрнут. Пользователь может переключить вручную, но блок
 * с ошибкой остаётся раскрытым, чтобы ошибку было видно.
 */
function Collapsible({ title, hint, summary, defaultOpen, forceOpen, children }: {
  title: string
  hint: string
  summary: string
  defaultOpen: boolean
  forceOpen: boolean
  children: React.ReactNode
}) {
  const [manual, setManual] = useState<boolean | null>(null)
  const bodyId = useId()
  const open = forceOpen || (manual ?? defaultOpen)
  return (
    <Card aria-label={title}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => { setManual(!open) }}
        className="flex w-full items-center justify-between gap-3 rounded-card px-4 py-3 text-left hover:bg-surface-2"
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-ink">{title}</span>
          <span className="block text-xs text-muted">{hint}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted">
          {summary}
          <ChevronDown aria-hidden className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open ? <div id={bodyId} className="border-t border-line"><CardBody className="space-y-3">{children}</CardBody></div> : null}
    </Card>
  )
}

/** Форма заказа из четырёх блоков (создание) либо из двух (правка: грузы меняются на вкладке «Грузы»). */
export function OrderForm({ mode, order, saved, submitting, error, onSubmit, onCancel, formId, onDirtyChange, initialClient }: Props) {
  const { t } = useTranslation()
  const { session, hasFeature } = useSession()
  const tz = session?.company.timezone
  const users = useUsers()
  const currency = useHandbookValues('currency')
  const transport = useHandbookValues('transport_condition')
  const delay = useHandbookValues('payment_delay_condition')
  const labels = useLabels(true)
  const legal = useLegalEntities()
  const defaultCurrency = currency.values.find((v) => v.code === 'KZT')?.id
  const [form, setForm] = useState<OrderFormState>(() => {
    const state = initialOrderState(order, { manager: session?.user.id, currency: undefined })
    return initialClient && !order ? { ...state, client: initialClient } : state
  })
  // какой заказ видел человек, открыв форму: правка отправляет только отличия от него
  const [opened, setOpened] = useState(() => ({ form, order }))
  const dirty = JSON.stringify(form) !== JSON.stringify(opened.form)
  // заказ сохранён или обновился, а в форме ничего не меняли: показываем свежие данные
  if (mode === 'edit' && order !== null && order.updated_at !== opened.order?.updated_at && (!dirty || saved === order.updated_at)) {
    const state = initialOrderState(order, { manager: session?.user.id, currency: undefined })
    const fresh = dirty ? { ...state, labels: form.labels } : state // метки сохраняются отдельным запросом следом
    setOpened({ form: fresh, order })
    setForm(fresh)
  }
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  const [local, setLocal] = useState<Record<string, string>>({})
  const formRef = useRef<HTMLFormElement>(null)
  const server: FormErrors = serverErrors(error, t, (path) => ORDER_KNOWN_PATH.test(path))
  const errors = { ...server.fields, ...local }
  useFocusInvalid(formRef, local)
  useFocusInvalid(formRef, error)

  const clientId = form.client?.id ?? null
  // «Недавние клиенты»: клиенты последних заказов - выбор в одно нажатие (только при создании)
  const recent = useQuery({
    queryKey: ['orders', 'recent-clients'],
    queryFn: ({ signal }) => api.get<{ results: { client: number; client_name: string }[] }>('/orders/', { ordering: '-created_at', page_size: 30 }, { signal }),
    enabled: mode === 'create',
    staleTime: 60_000,
  })
  // недавние клиенты: по последним заказам, с числом их заказов среди последних (как в макете)
  const recentClients = (() => {
    const map = new Map<number, { id: number; label: string; count: number }>()
    for (const o of recent.data?.results ?? []) {
      const hit = map.get(o.client)
      if (hit) hit.count += 1
      else map.set(o.client, { id: o.client, label: o.client_name, count: 1 })
    }
    return [...map.values()].slice(0, 6)
  })()
  const clientDetail = useQuery({
    queryKey: ['clients', 'detail', clientId],
    queryFn: ({ signal }) => getParty('clients', clientId ?? 0, signal),
    enabled: clientId !== null,
    staleTime: 60_000,
  })
  const contacts = clientDetail.data?.contacts ?? []

  const set = <K extends keyof OrderFormState>(key: K, value: OrderFormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
    setLocal((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)))
  }

  const setCargo = (index: number, next: ConsignmentForm) => {
    setForm((f) => ({ ...f, consignments: f.consignments.map((x, i) => (i === index ? next : x)) }))
  }

  const activeUsers = users.users.filter((u) => u.is_active || String(u.user_id) === form.manager)
  const userOptions = activeUsers.map((u) => ({ value: String(u.user_id), label: userLabel(u) }))
  const currencyValue = form.currency || (defaultCurrency !== undefined ? String(defaultCurrency) : '')

  // редкие поля «Дополнительно»: раскрыты, если в них уже есть значения (правка) или ошибка
  const extraValues = [
    form.client_ref, form.order_date, form.transport_condition, form.delivery_days, form.payment_delay_days,
    form.payment_delay_condition, form.forwarder, form.extra_managers.length > 0 ? 'x' : '', form.labels.length > 0 ? 'x' : '',
  ]
  const extraFilled = extraValues.filter((v) => v !== '').length
  const [extraInitiallyFilled] = useState(() => extraFilled > 0)
  const extraHasError = EXTRA_FIELDS.some((key) => errors[key] !== undefined)

  const submit = () => {
    const problems = validateOrder(form, mode, t)
    setLocal(problems)
    if (Object.keys(problems).length > 0) return
    const payload = (f: OrderFormState) => orderPayload({ ...f, currency: f.currency || currencyValue }, mode, tz, { sendManagers: users.allowed })
    onSubmit(mode === 'edit' && opened.order ? changedOnly(payload(opened.form), payload(form), opened.order) : payload(form), form.labels)
  }

  const isCreate = mode === 'create'
  if (mode === 'edit') {
    // карточка заказа (вкладка «Заказ») как в TransPRO: плоская форма без карточек, две колонки «Контакты» и «Ценник»
    const clientLine = [
      clientDetail.data?.bin_iin ? `${t('orders.binShort')} ${clientDetail.data.bin_iin}` : '',
      form.contract_number ? `${t('orders.contractShort')}: ${form.contract_number}` : '',
    ].filter(Boolean).join(' · ')
    const section = 'text-[13px] font-medium uppercase tracking-wide text-muted'
    return (
      <form
        ref={formRef}
        noValidate
        aria-label={t('orders.tabOverview')}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        className="max-w-4xl space-y-6"
      >
        <FormBanner message={server.banner} />
        <div className="grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-3">
          <TextField label={t('orders.clientRef')} value={form.client_ref} error={errors.client_ref} onChange={(e) => { set('client_ref', e.target.value) }} />
          <DateInput label={t('orders.orderDate')} value={form.order_date} error={errors.order_date} onChange={(v) => { set('order_date', v) }} />
          <MultiSelect
            label={t('orders.labels')}
            placeholder={t('orders.notSelected')}
            options={(labels.data ?? []).map((l) => ({ value: l.id, label: l.name }))}
            value={form.labels}
            onChange={(v) => { set('labels', v) }}
          />
        </div>
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-2">
          <section className="space-y-3" aria-label={t('orders.sectionContacts')}>
            <h3 className={section}>{t('orders.sectionContacts')}</h3>
            <div className="relative">
              <Combobox
                label={t('orders.client')}
                required
                value={form.client}
                queryKey={['clients', 'search']}
                fetchOptions={searchClients}
                error={errors.client}
                onChange={(client) => {
                  setForm((f) => ({ ...f, client, contact: '', contract: '' }))
                  setLocal((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'client')))
                }}
              />
              {clientId !== null ? (
                <Link to={`/clients/${String(clientId)}`} className="absolute right-0 top-0 inline-flex items-center gap-1 text-xs name-link">
                  {t('orders.openCard')}<ExternalLink className="size-3" aria-hidden="true" />
                </Link>
              ) : null}
              {clientLine ? <p className="mt-1 text-sm text-muted">{clientLine}</p> : null}
            </div>
            <ContractSelect
              owner={form.client ? { kind: 'client', id: form.client.id } : null}
              value={form.contract}
              error={errors.contract}
              currentLabel={form.contract_number}
              label={t('orders.contractWithClient')}
              onChange={(v, picked) => { setForm((f) => ({ ...f, contract: v, contract_number: picked ? picked.number : f.contract_number })) }}
            />
            {!hasFeature('counterparty_documents') ? (
              <TextField label={t('orders.contractWithClient')} value={form.contract_number} error={errors.contract_number} onChange={(e) => { set('contract_number', e.target.value) }} />
            ) : null}
            <Select label={t('orders.contact')} value={form.contact} disabled={clientId === null} placeholder={t('orders.notSelected')} options={contacts.map((c) => ({ value: String(c.id), label: c.name }))} error={errors.contact} onChange={(v) => { set('contact', v) }} />
            {users.allowed ? (
              <>
                <Select label={t('orders.manager')} value={form.manager} options={userOptions} error={errors.manager} onChange={(v) => { set('manager', v) }} />
                <Select label={t('orders.forwarder')} value={form.forwarder} placeholder={t('orders.forwarderNone')} options={userOptions} error={errors.forwarder} onChange={(v) => { set('forwarder', v) }} />
                <MultiSelect
                  label={t('orders.extraManagersShort')}
                  placeholder={t('common.notAssigned')}
                  options={activeUsers.map((u) => ({ value: u.user_id, label: userLabel(u) }))}
                  value={form.extra_managers}
                  hint={t('orders.extraManagersHint')}
                  error={errors.extra_managers}
                  onChange={(v) => { set('extra_managers', v) }}
                />
              </>
            ) : null}
            {legal.data && legal.data.length > 0 ? (
              <Select label={t('orders.legalEntity')} value={form.legal_entity} placeholder={t('orders.legalEntityDefault')} options={legal.data.map((e) => ({ value: String(e.id), label: e.name }))} error={errors.legal_entity} onChange={(v) => { set('legal_entity', v) }} />
            ) : null}
          </section>
          <section className="space-y-3" aria-label={t('orders.sectionPrice')}>
            <h3 className={section}>{t('orders.sectionPrice')}</h3>
            <TextField label={t('orders.clientRate')} inputMode="decimal" required value={form.client_rate} error={errors.client_rate} onChange={(e) => { set('client_rate', e.target.value) }} />
            {currency.allowed ? (
              <Select label={t('orders.currency')} value={currencyValue} options={selectableValues(currency.all, order?.currency).map((v) => ({ value: String(v.id), label: v.code || v.name }))} error={errors.currency} onChange={(v) => { set('currency', v) }} />
            ) : null}
            {transport.allowed ? (
              <Select label={t('orders.transportCondition')} value={form.transport_condition} placeholder={t('orders.notSelected')} options={selectableValues(transport.all, order?.transport_condition).map((v) => ({ value: String(v.id), label: v.name }))} error={errors.transport_condition} onChange={(v) => { set('transport_condition', v) }} />
            ) : null}
            <TextField label={t('orders.deliveryDays')} inputMode="numeric" value={form.delivery_days} error={errors.delivery_days} onChange={(e) => { set('delivery_days', e.target.value) }} />
            <TextField label={t('orders.paymentDelayDays')} inputMode="numeric" value={form.payment_delay_days} error={errors.payment_delay_days} onChange={(e) => { set('payment_delay_days', e.target.value) }} />
            {delay.allowed ? (
              <Select label={t('orders.paymentDelayCondition')} value={form.payment_delay_condition} placeholder={t('orders.notSelected')} options={selectableValues(delay.all, order?.payment_delay_condition).map((v) => ({ value: String(v.id), label: v.name }))} error={errors.payment_delay_condition} onChange={(v) => { set('payment_delay_condition', v) }} />
            ) : null}
          </section>
        </div>
        <TextArea label={t('common.comment')} value={form.comment} error={errors.comment} onChange={(e) => { set('comment', e.target.value) }} />
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          {onCancel ? <Button onClick={onCancel} disabled={submitting}>{t('common.cancel')}</Button> : null}
          <WriteButton type="submit" variant="primary" permission="orders.update" disabled={submitting}>
            {submitting ? t('common.saving') : t('common.save')}
          </WriteButton>
        </div>
      </form>
    )
  }

  return (
    <form
      ref={formRef}
      id={formId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
      className="space-y-4"
    >
      <FormBanner message={server.banner} />

      <Block title={t('orders.blockContacts')}>
        {isCreate && form.client === null && recentClients.length > 0 ? (
          <div className="mb-3 space-y-1.5" aria-label={t('orders.recentClients')} role="group">
            <p className="text-sm font-medium text-ink">{t('orders.recentClients')}</p>
            <div className="flex flex-wrap gap-2">
              {recentClients.map((c) => (
                <button key={c.id} type="button" className="min-h-11 rounded-control border border-line bg-surface px-3 py-1.5 text-left shadow-sm hover:border-brand-400"
                  onClick={() => { setForm((f) => ({ ...f, client: { id: c.id, label: c.label }, contact: '', contract: '' })); setLocal((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'client'))) }}>
                  <span className="block text-sm font-semibold text-ink">{c.label}</span>
                  <span className="block text-xs text-muted">{t('orders.recentCount', { count: c.count })}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Combobox
            label={t('orders.client')}
            required
            value={form.client}
            queryKey={['clients', isCreate ? 'search-active' : 'search']}
            fetchOptions={isCreate ? searchActiveClients : searchClients}
            error={errors.client}
            onChange={(client) => {
              setForm((f) => ({ ...f, client, contact: '', contract: '' }))
              setLocal((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'client')))
            }}
          />
          <Select
            label={t('orders.contact')}
            value={form.contact}
            disabled={clientId === null}
            placeholder={t('common.none')}
            options={contacts.map((c) => ({ value: String(c.id), label: c.name }))}
            error={errors.contact}
            onChange={(v) => { set('contact', v) }}
          />
          {users.allowed ? (
            <Select label={t('orders.manager')} value={form.manager} options={userOptions} error={errors.manager} onChange={(v) => { set('manager', v) }} />
          ) : (
            <p className="text-xs text-muted md:col-span-3">{t('orders.managerSelf')}</p>
          )}
          <ContractSelect
            owner={form.client ? { kind: 'client', id: form.client.id } : null}
            value={form.contract}
            error={errors.contract}
            currentLabel={form.contract_number}
            onChange={(v, picked) => { setForm((f) => ({ ...f, contract: v, contract_number: picked ? picked.number : f.contract_number })) }}
          />
          <TextField label={t('orders.contractNumber')} value={form.contract_number} disabled={form.contract !== ''} error={errors.contract_number} onChange={(e) => { set('contract_number', e.target.value) }} />
          {legal.data && legal.data.length > 0 ? (
            <Select label={t('orders.legalEntity')} value={form.legal_entity} placeholder={t('orders.legalEntityDefault')} options={legal.data.map((e) => ({ value: String(e.id), label: e.name }))} error={errors.legal_entity} onChange={(v) => { set('legal_entity', v) }} />
          ) : null}
        </div>
      </Block>

      <Block title={t('orders.blockPrice')}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <TextField label={t('orders.clientRate')} inputMode="decimal" required value={form.client_rate} error={errors.client_rate} onChange={(e) => { set('client_rate', e.target.value) }} />
          {currency.allowed ? (
            <Select label={t('orders.currency')} value={currencyValue} options={selectableValues(currency.all, order?.currency).map((v) => ({ value: String(v.id), label: v.code || v.name }))} error={errors.currency} onChange={(v) => { set('currency', v) }} />
          ) : null}
          <TextArea fieldClassName="col-span-2 md:col-span-4" label={t('common.comment')} value={form.comment} error={errors.comment} onChange={(e) => { set('comment', e.target.value) }} />
        </div>
      </Block>

      {isCreate ? (
        <>
          <Block title={t('orders.blockCargo')}>
            <p className="text-xs text-muted">{t('orders.cargoOptional')}</p>
            {errors.consignments ? <p role="alert" className="text-xs text-red-600">{errors.consignments}</p> : null}
            {form.consignments.map((c, index) => (
              <div key={c.key} className="space-y-2 rounded-control border border-line p-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium">{t('orders.cargoN', { n: index + 1 })}</h3>
                  <DeleteButton
                    label={t('orders.removeCargoN', { n: index + 1 })}
                    onClick={() => { set('consignments', form.consignments.filter((_, i) => i !== index)) }}
                  />
                </div>
                <CargoFields clientId={clientId} value={c} prefix={`consignments.${String(index)}.`} errors={errors} onChange={(next) => { setCargo(index, next) }} />
              </div>
            ))}
            <Button icon={Plus} className="w-full border-dashed! text-brand-700! hover:bg-brand-50!" onClick={() => { set('consignments', [...form.consignments, emptyConsignment()]) }}>{t('orders.addCargo')}</Button>
          </Block>
          <Block title={t('orders.blockRoute')}>
            {form.consignments.length === 0 ? <p className="text-xs text-muted">{t('orders.routeNeedsCargo')}</p> : null}
            {form.consignments.map((c, index) => (
              <div key={c.key} className="space-y-2">
                <h3 className="text-sm font-medium">{t('orders.cargoN', { n: index + 1 })}{c.name ? `: ${c.name}` : ''}</h3>
                <RouteFields clientId={clientId} value={c} prefix={`consignments.${String(index)}.`} errors={errors} onChange={(next) => { setCargo(index, next) }} />
              </div>
            ))}
          </Block>
        </>
      ) : null}

      <Collapsible
        title={t('orders.blockExtra')}
        hint={t('orders.blockExtraHint')}
        summary={extraFilled > 0 ? t('orders.extraFilled', { count: extraFilled }) : ''}
        defaultOpen={extraInitiallyFilled}
        forceOpen={extraHasError}
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <TextField label={t('orders.clientRef')} value={form.client_ref} error={errors.client_ref} onChange={(e) => { set('client_ref', e.target.value) }} />
          <DateInput label={t('orders.orderDate')} value={form.order_date} error={errors.order_date} onChange={(v) => { set('order_date', v) }} />
          {transport.allowed ? (
            <Select label={t('orders.transportCondition')} value={form.transport_condition} placeholder={t('common.none')} options={selectableValues(transport.all, order?.transport_condition).map((v) => ({ value: String(v.id), label: v.name }))} error={errors.transport_condition} onChange={(v) => { set('transport_condition', v) }} />
          ) : null}
          <TextField label={t('orders.deliveryDays')} inputMode="numeric" value={form.delivery_days} error={errors.delivery_days} onChange={(e) => { set('delivery_days', e.target.value) }} />
          <TextField label={t('orders.paymentDelayDays')} inputMode="numeric" value={form.payment_delay_days} error={errors.payment_delay_days} onChange={(e) => { set('payment_delay_days', e.target.value) }} />
          {delay.allowed ? (
            <Select label={t('orders.paymentDelayCondition')} value={form.payment_delay_condition} placeholder={t('common.none')} options={selectableValues(delay.all, order?.payment_delay_condition).map((v) => ({ value: String(v.id), label: v.name }))} error={errors.payment_delay_condition} onChange={(v) => { set('payment_delay_condition', v) }} />
          ) : null}
          {users.allowed ? (
            <>
              <Select label={t('orders.forwarder')} value={form.forwarder} placeholder={t('common.notAssigned')} options={userOptions} error={errors.forwarder} onChange={(v) => { set('forwarder', v) }} />
              <fieldset className="col-span-2 md:col-span-3">
                <legend className={`mb-1 ${LABEL_CLASS}`}>{t('orders.extraManagers')}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {activeUsers.map((u) => (
                    <Checkbox
                      key={u.user_id}
                      label={userLabel(u)}
                      checked={form.extra_managers.includes(u.user_id)}
                      onChange={(event) => {
                        set('extra_managers', event.target.checked ? [...form.extra_managers, u.user_id] : form.extra_managers.filter((id) => id !== u.user_id))
                      }}
                    />
                  ))}
                </div>
                {errors.extra_managers ? <p className="text-xs text-red-600">{errors.extra_managers}</p> : null}
              </fieldset>
            </>
          ) : null}
          {isCreate && labels.data && labels.data.length > 0 ? (
            <fieldset className="col-span-2 md:col-span-4">
              <legend className={`mb-1 ${LABEL_CLASS}`}>{t('orders.labels')}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {labels.data.map((l) => (
                  <Toggle key={l.id} label={<LabelChip label={l} />} checked={form.labels.includes(l.id)} onChange={(event) => { set('labels', event.target.checked ? [...form.labels, l.id] : form.labels.filter((id) => id !== l.id)) }} />
                ))}
              </div>
            </fieldset>
          ) : null}
        </div>
      </Collapsible>

      {formId ? null : <div className="flex justify-end gap-2">
        {onCancel ? <Button onClick={onCancel} disabled={submitting}>{t('common.cancel')}</Button> : null}
        <WriteButton type="submit" variant="primary" permission={isCreate ? 'orders.create' : 'orders.update'} disabled={submitting}>
          {submitting ? t('common.saving') : t('common.save')}
        </WriteButton>
      </div>}
    </form>
  )
}
