import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import type { Session } from '../../shared/api/types'
import { SESSION_KEY } from '../../shared/auth/sessionQuery'
import { useCanWrite } from '../../shared/auth/useCanWrite'
import { useSession } from '../../shared/auth/useSession'
import { useIsMobile } from '../../shared/hooks/useIsMobile'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { ArrowDown, ArrowUp, Check, LayoutDashboard, Plus, RotateCcw, SlidersHorizontal, X } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { pushToast } from '../../shared/ui/toast'
import { NewOrderLink } from '../orders/components/NewOrderLink'
import { SetupPrompt } from '../welcome/SetupPrompt'
import {
  CARDS, PRESETS, SPAN, cardDef, missingModules, permitted, phoneBoard, presetFor, resolveBoard, sizeOf,
  type Board, type CardId, type CardSize, type Preset,
} from './board'
import { CardBody, ProfitOnly } from './cards'
import { useDashboardSummary } from './hooks'
import { periodQuery, usePeriod } from './profitPeriod'

const SIZES: CardSize[] = ['S', 'M', 'W']

function useSaveBoard() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (board: Board | Record<string, never>) => api.patch<{ dashboard: Board }>('/profile/interface/', { dashboard: board }),
    onSuccess: (data) => {
      qc.setQueryData<Session>(SESSION_KEY, (old) => (old?.interface ? { ...old, interface: { ...old.interface, dashboard: data.dashboard } } : old))
    },
  })
}

/** Полоса управления карточкой в режиме настройки: выше/ниже, размер, убрать. */
function CardTools({ id, index, total, size, onMove, onSize, onRemove }: {
  id: CardId; index: number; total: number; size: CardSize
  onMove: (delta: -1 | 1) => void; onSize: (s: CardSize) => void; onRemove: () => void
}) {
  const { t } = useTranslation()
  const name = t(`dashboard.cards.${id}.title`)
  const btn = 'inline-flex size-7 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30'
  return (
    <div className="mb-1.5 flex items-center gap-1 rounded-control border border-dashed border-brand-400 bg-brand-50/60 px-2 py-1 dark:bg-white/5">
      <span className="min-w-0 flex-1 truncate text-xs font-semibold">{name}</span>
      <div role="group" aria-label={t('dashboard.board.size', { name })} className="mr-1 hidden overflow-hidden rounded-control border border-line md:inline-flex">
        {SIZES.map((s) => (
          <button key={s} type="button" aria-pressed={size === s} onClick={() => { onSize(s) }}
            className={`px-2 text-xs leading-6 ${size === s ? 'bg-brand-600 text-brand-fg' : 'bg-surface text-muted hover:text-ink'}`}>
            {t(`dashboard.board.sizes.${s}`)}
          </button>
        ))}
      </div>
      <button type="button" className={btn} disabled={index === 0} onClick={() => { onMove(-1) }} aria-label={t('dashboard.board.up', { name })}><ArrowUp className="size-4" aria-hidden="true" /></button>
      <button type="button" className={btn} disabled={index === total - 1} onClick={() => { onMove(1) }} aria-label={t('dashboard.board.down', { name })}><ArrowDown className="size-4" aria-hidden="true" /></button>
      <button type="button" className={btn} onClick={onRemove} aria-label={t('dashboard.board.remove', { name })}><X className="size-4" aria-hidden="true" /></button>
    </div>
  )
}

/** Панель «Добавить карточку» и готовые наборы; карточки без модуля - серым с подсказкой, какой модуль нужен. */
function Library({ board, setBoard }: { board: Board; setBoard: (b: Board) => void }) {
  const { t } = useTranslation()
  const access = useSession()
  const off = CARDS.filter((c) => !board.cards.includes(c.id) && permitted(c, access))
  const free = off.filter((c) => missingModules(c, access).length === 0)
  const locked = off.filter((c) => missingModules(c, access).length > 0)
  const preset = (p: Preset) => { setBoard(resolveBoard({ cards: PRESETS[p] }, access)) }
  return (
    <section aria-label={t('dashboard.board.library')} className="space-y-3 rounded-card border border-dashed border-brand-400 bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{t('dashboard.board.presets')}</span>
        {(['car', 'fwd', 'mix'] as const).map((p) => (
          <Button key={p} variant="secondary" onClick={() => { preset(p) }}>{t(`dashboard.board.preset.${p}`)}</Button>
        ))}
      </div>
      <div>
        <p className="mb-1.5 text-sm font-semibold">{t('dashboard.board.add')}</p>
        {free.length === 0 ? <p className="text-sm text-muted">{t('dashboard.board.allAdded')}</p> : (
          <div className="flex flex-wrap gap-2">
            {free.map((c) => (
              <Button key={c.id} variant="secondary" onClick={() => { setBoard({ ...board, cards: [...board.cards, c.id] }) }}>
                <Plus className="size-4" aria-hidden="true" /> {t(`dashboard.cards.${c.id}.title`)}
              </Button>
            ))}
          </div>
        )}
      </div>
      {locked.length > 0 ? (
        <ul className="space-y-1 text-sm text-muted">
          {locked.map((c) => {
            const lack = missingModules(c, access)
            return (
              <li key={c.id}>
                <span className="font-medium">{t(`dashboard.cards.${c.id}.title`)}</span>
                {' - '}
                {t(c.anyModules ? 'dashboard.board.needAny' : 'dashboard.board.need', { count: lack.length, modules: lack.map((m) => t(`dashboard.board.modules.${m}`)).join(c.anyModules ? t('dashboard.board.or') : ', ') })}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

export function DashboardPage() {
  const { t } = useTranslation()
  const canCreate = useCanWrite('orders.create')
  const access = useSession()
  const { hasPermission, hasModule, session } = access
  const [period] = usePeriod()
  const canSummary = hasModule('logistics') && hasPermission('orders.view')
  const query = useDashboardSummary(canSummary, periodQuery(period, session?.company.timezone ?? 'UTC') ?? undefined)
  const data = query.data
  const saved = resolveBoard(session?.interface?.dashboard, access)
  const [draft, setDraft] = useState<Board | null>(null)
  const editing = draft !== null
  const isMobile = useIsMobile()
  // на телефоне по умолчанию только главное; настройка всегда начинается с полного набора, он общий с компьютером
  const board = draft ?? (isMobile ? phoneBoard(session?.interface?.dashboard, saved) : saved)
  const save = useSaveBoard()
  // без модуля финансов карточки «Деньги» нет - тогда прибыль из сводки заказов, как раньше
  const profitOnly = !(hasModule('finance') && hasPermission('finance.view')) && data !== undefined && data.month_profit !== null

  const empty = data !== undefined && data.active_orders === 0 && data.completed_orders === 0 && data.clients === 0 && data.carriers === 0 &&
    data.orders_by_status.every((s) => s.count === 0)

  const move = (i: number, delta: -1 | 1) => {
    const j = i + delta
    const cards = board.cards.map((c, k) => (k === i ? board.cards[j] : k === j ? board.cards[i] : c)) as CardId[]
    setDraft({ ...board, cards })
  }
  const finish = () => {
    if (!draft) return
    save.mutate(draft, {
      onSuccess: () => { setDraft(null); pushToast('success', t('dashboard.board.saved')) },
      onError: (e) => { pushToast('error', errorMessage(e, t)) },
    })
  }
  const reset = () => {
    save.mutate({}, {
      onSuccess: () => { setDraft(null); pushToast('success', t('dashboard.board.resetDone')) },
      onError: (e) => { pushToast('error', errorMessage(e, t)) },
    })
  }

  // кнопки без подписей, только значки; стоят над карточками справа, а не в верхней полосе
  const actions = editing ? (
    <>
      <Button variant="ghost" icon={X} aria-label={t('common.cancel')} title={t('common.cancel')} onClick={() => { setDraft(null) }} />
      <Button variant="secondary" icon={RotateCcw} aria-label={t('dashboard.board.reset')} title={t('dashboard.board.resetHint', { name: t(`dashboard.board.preset.${presetFor(access)}`) })} onClick={reset} disabled={save.isPending} />
      <Button variant="primary" icon={Check} aria-label={t('common.save')} title={t('common.save')} onClick={finish} disabled={save.isPending} />
    </>
  ) : (
    <Button variant="secondary" icon={SlidersHorizontal} aria-label={t('dashboard.board.edit')} title={t('dashboard.board.edit')} onClick={() => { setDraft(saved) }} />
  )

  // телефон: тёмная шапка с прибылью стоит сразу под верхней полосой, остальное - ниже неё
  const hero = isMobile && !editing
  const heroMoney = hero && board.cards[0] === 'money'
  const cards = heroMoney ? board.cards.slice(1) : board.cards
  const toolbar = <div className="flex justify-end gap-2">{actions}</div>

  return (
    <div className="space-y-4">
      <PageHeader icon={LayoutDashboard} title={t('nav.dashboard')} />
      {heroMoney ? <CardBody id="money" data={data} bleed /> : null}
      {hero && profitOnly ? <ProfitOnly data={data} bleed /> : null}
      {hero ? null : toolbar}
      {hero ? null : <SetupPrompt />}
      {canSummary && query.isPending ? <Spinner label={t('common.loading')} /> : null}
      {query.isError ? (
        <div className="space-y-2">
          <Banner kind="error">{errorMessage(query.error, t)}</Banner>
          <Button onClick={() => void query.refetch()}>{t('common.retry')}</Button>
        </div>
      ) : null}
      {editing ? <Library board={board} setBoard={setDraft} /> : null}
      {!editing && !hero && profitOnly ? <ProfitOnly data={data} /> : null}
      {!editing && empty ? (
        <EmptyState title={t('dashboard.emptyTitle')} hint={t('dashboard.emptyHint')}>
          {canCreate ? <NewOrderLink /> : null}
        </EmptyState>
      ) : null}
      {board.cards.length === 0 ? (
        <p className="text-sm text-muted">{t('dashboard.board.none')}</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 md:gap-4 lg:grid-cols-6">
          {cards.map((id, i) => {
            const size = sizeOf(board, id)
            const body = <CardBody id={id} data={data} />
            return (
              <div key={id} className={`flex min-w-0 flex-col ${SPAN[size]}`}>
                {editing ? (
                  <CardTools id={id} index={i} total={board.cards.length} size={size}
                    onMove={(d) => { move(i, d) }}
                    onSize={(s) => { setDraft({ ...board, sizes: { ...board.sizes, [id]: s === cardDef(id).size ? undefined : s } }) }}
                    onRemove={() => { setDraft({ ...board, cards: board.cards.filter((c) => c !== id) }) }} />
                ) : null}
                <div className={`flex-1 ${editing ? 'pointer-events-none select-none opacity-90' : ''}`}>{body}</div>
              </div>
            )
          })}
        </div>
      )}
      {hero ? <SetupPrompt /> : null}
      {hero ? toolbar : null}
    </div>
  )
}
