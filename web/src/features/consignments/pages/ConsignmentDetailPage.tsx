import { pushToast } from '../../../shared/ui/toast'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { ApiError, errorMessage } from '../../../shared/api/errors'
import { useSession } from '../../../shared/auth/useSession'
import { EntityHistory } from '../../../shared/entity/EntityHistory'
import { SubjectComments, useCommentsCount } from '../../../shared/entity/SubjectComments'
import { serverErrors, NO_ERRORS, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { codecs, useUrlState } from '../../../shared/hooks/useUrlState'
import { Banner } from '../../../shared/ui/Banner'
import { Badge } from '../../../shared/ui/Badge'
import { Button } from '../../../shared/ui/Button'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { Boxes, FileText, History, MessageSquare, Package, Route } from '../../../shared/ui/icons'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Spinner } from '../../../shared/ui/Spinner'
import { Tabs, type TabDef } from '../../../shared/ui/Tabs'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { ConsignmentFields } from '../../orders/components/ConsignmentFields'
import { RouteLane } from '../../orders/components/RouteLane'
import { useSaveConsignment } from '../../orders/hooks'
import {
  CONSIGNMENT_KNOWN_PATH, consignmentFromApi, consignmentPayload, validateConsignment, type ConsignmentForm,
} from '../../orders/orderForm'
import type { OrderConsignment } from '../../orders/types'
import { BoxesEditor } from '../components/BoxesEditor'
import { ConsignmentTripsTab } from '../components/ConsignmentTripsTab'
import { useConsignment } from '../hooks'

const TABS = ['overview', 'params', 'trips', 'comments', 'history'] as const
const SCHEMA = { tab: codecs.oneOf(TABS, 'overview') }

function Overview({ consignment, clientId }: { consignment: OrderConsignment & { order: number }; clientId: number }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const tz = session?.company.timezone
  const [form, setForm] = useState<ConsignmentForm>(() => consignmentFromApi(consignment, tz))
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const save = useSaveConsignment()
  const ref = useRef<HTMLFormElement>(null)
  useFocusInvalid(ref, errors)
  const submit = () => {
    const local: Record<string, string> = {}
    validateConsignment(form, '', t, local)
    const fields = Object.fromEntries(Object.entries(local).map(([k, v]) => [k.replace(/^\./, ''), v]))
    if (Object.keys(fields).length > 0) { setErrors({ fields, banner: undefined }); return }
    setErrors(NO_ERRORS)
    save.mutate(
      { id: consignment.id, body: consignmentPayload(form, tz) },
      { onSuccess: () => { pushToast('success', t('toasts.consignments.saved')) }, onError: (error) => { setErrors(serverErrors(error, t, (p) => CONSIGNMENT_KNOWN_PATH.test(p))) } },
    )
  }
  return (
    <form ref={ref} noValidate onSubmit={(e) => { e.preventDefault(); submit() }} className="space-y-3">
      <FormBanner message={errors.banner} />
      {consignment.route ? <RouteLane route={consignment.route} /> : null}
      <ConsignmentFields value={form} onChange={setForm} prefix="" errors={errors.fields} clientId={clientId} />
      <div className="flex justify-end">
        <WriteButton type="submit" variant="primary" permission="consignments.update" disabled={save.isPending}>
          {save.isPending ? t('common.saving') : t('common.save')}
        </WriteButton>
      </div>
    </form>
  )
}

/** /consignments/:id: карточка груза - основное, параметры груза, комментарии, история. */
export function ConsignmentDetailPage() {
  const { t } = useTranslation()
  const params = useParams()
  const rawId = params.id ?? ''
  const id = /^\d{1,12}$/.test(rawId) ? Number(rawId) : null
  const query = useConsignment(id)
  const [state, setState] = useUrlState(SCHEMA)
  const { hasPermission } = useSession()
  const commentsCount = useCommentsCount('consignment', id ?? 0, query.data !== undefined)

  if (id === null || (query.isError && query.error instanceof ApiError && query.error.status === 404)) {
    return (
      <EmptyState title={t('consignments.notFound')}>
        <Link to="/consignments" className="text-sm text-brand-700 hover:underline dark:text-brand-300">{t('nav.consignments')}</Link>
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
  const c = query.data
  if (!c) return <Spinner label={t('common.loading')} />

  const tabs: TabDef[] = [
    { key: 'overview', label: t('consignments.tabOverview'), icon: FileText },
    { key: 'params', label: t('consignments.tabParams'), icon: Boxes },
    ...(hasPermission('trips.view') ? [{ key: 'trips', label: t('consignments.tabTrips'), icon: Route }] : []),
    { key: 'comments', label: t('entity.comments'), icon: MessageSquare, count: commentsCount.data || undefined },
    { key: 'history', label: t('orders.tabHistory'), icon: History },
  ]
  const active = tabs.some((x) => x.key === state.tab) ? state.tab : 'overview'
  const summary = c.boxes_summary

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Boxes}
        back={{ to: '/consignments', label: t('nav.consignments') }}
        title={c.name}
        meta={
          <>
            <Badge>{c.status_name}</Badge>
            {hasPermission('orders.view') ? (
              <Link to={`/orders/${String(c.order)}`} className="inline-flex items-center gap-1 text-sm name-link">
                <Package className="size-4" aria-hidden /> {c.order_number}
              </Link>
            ) : null}
            {c.attribute_names && c.attribute_names.length > 0 ? c.attribute_names.map((n) => <Badge key={n} tone="info">{n}</Badge>) : null}
            {summary ? <span className="text-sm text-muted">{t('consignments.boxesTotal', { places: summary.places, weight: summary.weight_kg, volume: summary.volume_m3 })}</span> : null}
          </>
        }
      />
      <Tabs tabs={tabs} pinned active={active} label={t('consignments.tabs')} onChange={(tab) => { setState({ tab: TABS.find((x) => x === tab) ?? 'overview' }, { replace: true }) }} />
      <div role="tabpanel" id={`panel-${active}`} aria-labelledby={`tab-${active}`}>
        {active === 'overview' ? <Overview key={c.id} consignment={c} clientId={c.client} /> : null}
        {active === 'params' ? <BoxesEditor consignmentId={c.id} /> : null}
        {active === 'trips' ? <ConsignmentTripsTab consignmentId={c.id} /> : null}
        {active === 'comments' ? <SubjectComments kind="consignment" id={c.id} /> : null}
        {active === 'history' ? <EntityHistory objectType="forwarding.consignment" objectId={c.id} /> : null}
      </div>
    </div>
  )
}
