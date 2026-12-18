import { Plus } from 'lucide-react'
import { AddressesPanel } from '../components/AddressesPanel'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { ApiError, errorMessage } from '../../../shared/api/errors'
import { useSession } from '../../../shared/auth/useSession'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { useFormat } from '../../../shared/format/useFormat'
import { useDebts } from '../../finance/hooks'
import { EntityHistory } from '../../../shared/entity/EntityHistory'
import { SubjectComments, useCommentsCount } from '../../../shared/entity/SubjectComments'
import { codecs, useUrlState } from '../../../shared/hooks/useUrlState'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Card, CardBody } from '../../../shared/ui/Card'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { Archive, ArchiveRestore, Building2, FileText, History, Info, Landmark, Mail, MapPin, MessageSquare, Phone, Route, Truck } from '../../../shared/ui/icons'
import { DeleteButton, WriteIconButton } from '../../../shared/ui/IconButton'
import { pushToast } from '../../../shared/ui/toast'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { SubjectLabels } from '../../labels/SubjectLabels'
import { ComposeMailButton } from '../../mail/ComposeMailButton'
import { EntityMail } from '../../mail/EntityMail'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Spinner } from '../../../shared/ui/Spinner'
import { Tabs, type TabDef } from '../../../shared/ui/Tabs'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { ContactsPanel } from '../components/ContactsPanel'
import { PartyDocumentsPanel } from '../components/PartyDocumentsPanel'
import { VehiclesPanel } from '../components/VehiclesPanel'
import { BankAccountsPanel } from '../../contracts/BankAccountsPanel'
import { PartyCardFields } from '../components/PartyFields'
import { usePartyForm } from '../components/usePartyForm'
import { useDeleteParty, useParty, useSetPartyStatus } from '../hooks'
import type { Carrier, Client, Party, PartyKind } from '../types'

const TABS = ['main', 'contacts', 'addresses', 'vehicles', 'requisites', 'documents', 'mail', 'comments', 'history'] as const
const SCHEMA = { tab: codecs.oneOf(TABS, 'main') }
const FORM_ID = 'party-card-form'

function Content({ kind, party, onSaved }: { kind: PartyKind; party: Party; onSaved: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { hasPermission, hasModule, hasFeature } = useSession()
  const remove = useDeleteParty(kind)
  const setStatus = useSetPartyStatus(kind)
  const [state, setState] = useUrlState(SCHEMA)
  const [deleting, setDeleting] = useState(false)
  // банковские счета - отдельный блок (единый источник), поэтому bank/iban формой не отправляются
  const { api, formRef } = usePartyForm(kind, party, onSaved, { includeBank: false, full: true })
  const owner = { kind: kind === 'clients' ? ('client' as const) : ('carrier' as const), id: party.id }
  const permission = `${kind}.update`
  const archived = party.status === 'inactive'

  // «Документы» - функция тарифа; «ТС» перевозчика - только экспедиторам без автопарка (иначе ТС берутся из автопарка)
  const counterpartyDocs = hasFeature('counterparty_documents')
  const carrierVehicles = hasModule('forwarding') && !hasModule('fleet')
  const commentsCount = useCommentsCount(owner.kind, party.id, hasPermission(`${kind}.view`))
  const tabs: TabDef[] = [
    { key: 'main', label: t('parties.tabMain'), icon: Info },
    { key: 'contacts', label: t('parties.tabContacts'), icon: Phone, count: party.contacts_count || undefined },
    { key: 'addresses', label: t('parties.addresses.title'), icon: MapPin, count: party.addresses_count || undefined },
    ...(kind === 'carriers' && carrierVehicles ? [{ key: 'vehicles', label: t('parties.tabVehicles'), icon: Truck, count: (party as Carrier).vehicles_count || undefined }] : []),
    { key: 'requisites', label: t('parties.tabRequisites'), icon: Landmark, count: party.accounts?.length || undefined },
    ...(counterpartyDocs ? [{ key: 'documents', label: t('parties.tabDocuments'), icon: FileText, count: party.documents_count || undefined }] : []),
    ...(hasPermission('mail.view') ? [{ key: 'mail', label: t('mail.tabTitle'), icon: Mail }] : []),
    { key: 'comments', label: t('entity.comments'), icon: MessageSquare, count: commentsCount.data || undefined },
    { key: 'history', label: t('parties.tabHistory'), icon: History },
  ]
  const active = tabs.some((x) => x.key === state.tab) ? state.tab : 'main'
  const inForm = active === 'main'
  const ordersCount = kind === 'clients' ? (party as Client).orders_count : null
  const canNewOrder = useCanWrite('orders.create')

  // архив: запись скрывается из выбора в заказах, но остаётся в списке (фильтр «Статус») и в истории; возврат - тем же значком
  const toggleArchive = () => {
    const next = archived ? 'active' : 'inactive'
    setStatus.mutate(
      { id: party.id, status: next },
      {
        onSuccess: () => { pushToast('success', t(`parties.${kind}.${archived ? 'restoredToast' : 'archivedToast'}`)) },
        onError: (error) => { pushToast('error', errorMessage(error, t)) },
      },
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={kind === 'clients' ? Building2 : Truck}
        back={{ to: `/${kind}`, label: t(`nav.${kind}`) }}
        title={party.name}
        meta={
          <>
            {!party.work_allowed ? <Badge tone="warning">{t(kind === 'clients' ? 'parties.workStoppedClient' : 'parties.workStoppedCarrier')}</Badge> : null}
            <SubjectLabels kind={owner.kind} id={party.id} labels={party.labels} />
          </>
        }
        actions={
          <>
            {kind === 'clients' && canNewOrder && !archived ? (
              <Link to={`/orders?new=1&for=${String(party.id)}&forName=${encodeURIComponent(party.name)}`} className="inline-flex h-9 items-center gap-1.5 rounded-control bg-brand-600 px-3 text-sm font-medium text-brand-fg hover:bg-brand-700">
                <Plus className="size-4" aria-hidden="true" />{t('orders.new')}
              </Link>
            ) : null}
            <ComposeMailButton context={kind === 'clients' ? { client: party.id } : { carrier: party.id }} />
            {kind === 'carriers' ? <Link
              to={`/trips?carrier=${String(party.id)}`}
              className="inline-flex h-9 items-center gap-2 rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink shadow-sm transition-colors hover:bg-surface-2"
            >
              <Route className="size-4" aria-hidden="true" />
              {t('parties.tabTrips')}
            </Link> : null}
            <span
              className={`inline-flex h-6 items-center whitespace-nowrap rounded-md border px-2 text-xs font-medium ${
                archived
                  ? 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-400'
              }`}
            >
              {t(archived ? 'parties.archivedBadge' : 'common.active')}
            </span>
            <WriteIconButton
              permission={permission}
              className="!text-ink"
              icon={archived ? ArchiveRestore : Archive}
              label={t(archived ? 'parties.restore' : 'parties.archive')}
              disabled={setStatus.isPending}
              onClick={toggleArchive}
            />
            {hasPermission(`${kind}.delete`) ? <DeleteButton permission={`${kind}.delete`} label={t('common.delete')} onClick={() => { setDeleting(true) }} /> : null}
          </>
        }
      />
      <PartyTotals kind={kind} id={party.id} ordersCount={ordersCount} />
      <Tabs tabs={tabs} pinned active={active} label={t('parties.tabs')} onChange={(tab) => { setState({ tab: TABS.find((x) => x === tab) ?? 'main' }, { replace: true }) }} />
      <div role="tabpanel" id={`panel-${active}`} aria-labelledby={`tab-${active}`}>
        {/* форма одна: введённое не теряется при переключении вкладок, «Сохранить» отправляет всё сразу */}
        <form id={FORM_ID} ref={formRef} noValidate onSubmit={(event) => { event.preventDefault(); if (api.canSave) api.submit() }} hidden={!inForm}>
          <div className="space-y-3">
            <FormBanner message={api.errors.banner} />
            {active === 'main' ? (
              <Card>
                <CardBody>
                  <PartyCardFields
                    kind={kind}
                    party={party}
                    api={api}
                    footer={
                      <WriteButton permission={permission} variant="primary" type="submit" form={FORM_ID} disabled={api.isPending}>
                        {api.isPending ? t('common.saving') : t('common.save')}
                      </WriteButton>
                    }
                  />
                </CardBody>
              </Card>
            ) : null}
          </div>
        </form>
        {active === 'contacts' ? <ContactsPanel owner={owner} /> : null}
        {active === 'vehicles' && kind === 'carriers' ? <VehiclesPanel carrierId={party.id} /> : null}
        {active === 'requisites' ? <BankAccountsPanel owner={owner} /> : null}
        {active === 'addresses' ? <AddressesPanel owner={owner} /> : null}
        {active === 'documents' ? <PartyDocumentsPanel owner={owner} party={party} /> : null}
        {active === 'mail' ? <EntityMail source={kind === 'clients' ? { client: party.id } : { carrier: party.id }} /> : null}
        {active === 'comments' ? <SubjectComments kind={owner.kind} id={party.id} /> : null}
        {active === 'history' ? <EntityHistory objectType={`forwarding.${kind === 'clients' ? 'client' : 'carrier'}`} objectId={party.id} /> : null}
      </div>
      <ConfirmDialog
        open={deleting}
        danger
        title={t(`parties.${kind}.deleteTitle`)}
        message={t(`parties.${kind}.deleteMessage`, { name: party.name })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { remove.mutate(party.id, { onSuccess: () => void navigate(`/${kind}`, { replace: true }) }) }}
        onCancel={() => { setDeleting(false); remove.reset() }}
      />
    </div>
  )
}

/** Карточка клиента или перевозчика: вкладки Основное / Контакты / Реквизиты / Документы / Заказы (Рейсы) / История. */
export function PartyDetailPage({ kind }: { kind: PartyKind }) {
  const { t } = useTranslation()
  const params = useParams()
  const rawId = params.id ?? ''
  const id = /^\d{1,12}$/.test(rawId) ? Number(rawId) : null
  const query = useParty(kind, id)
  // после сохранения форма пересоздаётся из свежих данных (а не при каждом фоновом обновлении: введённое не пропадёт)
  const [version, setVersion] = useState(0)

  if (id === null || (query.isError && query.error instanceof ApiError && query.error.status === 404)) {
    return (
      <EmptyState icon={kind === 'clients' ? Building2 : Truck} title={t(`parties.${kind}.notFound`)}>
        <Link to={`/${kind}`} className="text-sm text-brand-700 hover:underline dark:text-brand-300">{t(`nav.${kind}`)}</Link>
      </EmptyState>
    )
  }
  if (query.isError) {
    return (
      <div className="space-y-2">
        <Banner kind="error">{errorMessage(query.error, t)}</Banner>
        <Button onClick={() => void query.refetch()}>{t('common.retry')}</Button>
      </div>
    )
  }
  if (!query.data) return <Spinner label={t('common.loading')} />
  return (
    <Content
      key={`${String(query.data.id)}-${String(version)}`}
      kind={kind}
      party={query.data}
      onSaved={() => { void query.refetch().then(() => { setVersion((v) => v + 1) }) }}
    />
  )
}

/** Строка итогов карточки: заказов (у клиента), долг и просрочка (клиент нам / мы перевозчику) - при финансах. */
function PartyTotals({ kind, id, ordersCount }: { kind: PartyKind; id: number; ordersCount: number | null }) {
  const { t } = useTranslation()
  const { money } = useFormat()
  const { hasModule, hasPermission } = useSession()
  const withFinance = hasModule('finance') && hasPermission('finance.view')
  const debts = useDebts(kind, withFinance).data
  const row = debts?.results.find((r) => r.id === id)
  const cur = debts?.base_currency ?? 'KZT'
  const items = [
    ...(ordersCount !== null ? [{ key: 'orders', label: t('parties.totals.orders'), value: String(ordersCount), to: `/orders?client=${String(id)}`, tone: '' }] : []),
    ...(withFinance ? [
      { key: 'debt', label: t(kind === 'clients' ? 'parties.totals.debt' : 'parties.totals.weOwe'), value: money(row?.balance_kzt ?? '0', cur), to: kind === 'clients' ? '/finance?tab=debts' : '/finance?tab=debts&kind=carriers', tone: Number(row?.balance_kzt ?? 0) > 0 ? 'text-amber-700 dark:text-amber-300' : '' },
      { key: 'overdue', label: t('parties.totals.overdue'), value: money(row?.overdue_kzt ?? '0', cur), to: kind === 'clients' ? '/finance?tab=debts' : '/finance?tab=debts&kind=carriers', tone: Number(row?.overdue_kzt ?? 0) > 0 ? 'text-red-600 dark:text-red-400' : '' },
    ] : []),
  ]
  if (items.length === 0) return null
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-2 rounded-card border border-line bg-surface px-4 py-3 shadow-card">
      {items.map((i) => (
        <div key={i.key}>
          <dt className="text-xs text-muted">{i.label}</dt>
          <dd><Link to={i.to} className={`text-base font-semibold tabular-nums hover:underline ${i.tone}`}>{i.value}</Link></dd>
        </div>
      ))}
    </dl>
  )
}
