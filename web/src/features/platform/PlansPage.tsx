import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { PlanDrawer } from './PlanDrawer'
import { useDeletePlan, usePlanAction, usePlans, useReorder } from './hooks'
import type { AdminPlan, PlanStatus } from './types'
import { ManageHeader } from './ManageHeader'
import { Plus, Archive, ArchiveRestore, ArrowDown, ArrowUp, EyeOff, Rocket, Star, Trash2 } from '../../shared/ui/icons'
import { IconButton } from '../../shared/ui/IconButton'

const TONE: Record<PlanStatus, 'neutral' | 'success' | 'warning'> = { draft: 'neutral', active: 'success', archived: 'warning' }

/** Администратор платформы: тарифы - создание, состав, лимиты, статусы, порядок, тариф по умолчанию. */
export function PlansPage() {
  const { t } = useTranslation()
  const { money } = useFormat()
  const plans = usePlans()
  const action = usePlanAction()
  const remove = useDeletePlan()
  const reorder = useReorder()
  const [editor, setEditor] = useState<{ plan: AdminPlan | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<AdminPlan | null>(null)
  const [error, setError] = useState<string>()
  const rows = plans.data ?? []

  const run = (code: string, name: 'publish' | 'unpublish' | 'archive' | 'restore' | 'set-default') => {
    setError(undefined)
    action.mutate({ code, action: name }, { onError: (e) => { setError(errorMessage(e, t)) } })
  }
  const move = (index: number, delta: number) => {
    const codes = rows.map((p) => p.code)
    const target = index + delta
    if (target < 0 || target >= codes.length) return
    const [item] = codes.splice(index, 1)
    if (item === undefined) return
    codes.splice(target, 0, item)
    setError(undefined)
    reorder.mutate(codes, { onError: (e) => { setError(errorMessage(e, t)) } })
  }

  return (
    <div className="space-y-3">
      <ManageHeader
        active="plans"
        actions={<Button variant="primary" icon={Plus} onClick={() => { setEditor({ plan: null, nonce: Date.now() }) }}>{t('platform.plans.new')}</Button>}
      />
      {error ? <Banner kind="error">{error}</Banner> : null}
      {plans.isError ? (
        <Banner kind="error">{errorMessage(plans.error, t)} <Button onClick={() => void plans.refetch()}>{t('common.retry')}</Button></Banner>
      ) : rows.length === 0 && !plans.isFetching ? (
        <EmptyState title={t('platform.plans.empty')} hint={t('platform.plans.emptyHint')} />
      ) : (
        <ul aria-label={t('nav.platformPlans')} className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {rows.map((p, index) => (
            <li key={p.code} className="name-link-host flex flex-col gap-2.5 rounded-card border border-line bg-surface p-3 shadow-card md:p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <button type="button" className="block max-w-full truncate text-left text-base font-semibold name-link" onClick={() => { setEditor({ plan: p, nonce: Date.now() }) }}>
                    {p.name}
                  </button>
                  <p className="mt-0.5 text-sm text-ink">{money(p.price, p.currency)}{(p.billing_type as string) !== '' ? ` / ${t(`platform.plans.periods.${p.billing_type}`)}` : ''}</p>
                </div>
                <span className="flex shrink-0 flex-wrap justify-end gap-1">
                  <Badge tone={TONE[p.status]}>{t(`platform.plans.status.${p.status}`)}</Badge>
                  {p.is_default ? <Badge tone="info">{t('platform.plans.default')}</Badge> : null}
                </span>
              </div>
              <p className="text-xs text-muted">{t('platform.plans.subscriptions')}: <b className="text-ink">{p.subscriptions_count}</b></p>
              <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
                <span className="flex gap-1">
                  <IconButton icon={ArrowUp} label={t('platform.plans.moveUp', { name: p.name })} disabled={index === 0 || reorder.isPending} onClick={() => { move(index, -1) }} />
                  <IconButton icon={ArrowDown} label={t('platform.plans.moveDown', { name: p.name })} disabled={index === rows.length - 1 || reorder.isPending} onClick={() => { move(index, 1) }} />
                </span>
                {p.status === 'draft' ? <IconButton icon={Rocket} label={t('platform.plans.publish')} onClick={() => { run(p.code, 'publish') }} /> : null}
                {p.status === 'active' && !p.is_default ? <IconButton icon={EyeOff} label={t('platform.plans.unpublish')} onClick={() => { run(p.code, 'unpublish') }} /> : null}
                {p.status === 'active' && !p.is_default ? <IconButton icon={Star} label={t('platform.plans.makeDefault')} onClick={() => { run(p.code, 'set-default') }} /> : null}
                {p.status !== 'archived' && !p.is_default ? <IconButton icon={Archive} label={t('platform.plans.archive')} onClick={() => { run(p.code, 'archive') }} /> : null}
                {p.status === 'archived' ? <IconButton icon={ArchiveRestore} label={t('platform.plans.restore')} onClick={() => { run(p.code, 'restore') }} /> : null}
                {!p.is_default ? <IconButton icon={Trash2} tone="danger" label={t('platform.plans.deleteNamed', { name: p.name })} onClick={() => { setToDelete(p) }} className="ml-auto" /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editor ? <PlanDrawer key={editor.nonce} plan={editor.plan} onClose={() => { setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('platform.plans.deleteTitle')}
        message={t('platform.plans.deleteMessage', { name: toDelete?.name ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.code, { onSuccess: () => { setToDelete(null) } }) }}
      />
    </div>
  )
}
