import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from '../../../shared/auth/useSession'
import type { ReportDraft } from '../../reports/api'
import type { DriverReportData } from '../../reports/types'
import { useOffline } from '../offline/context'
import { enqueueReport } from '../offline/queue'
import { fromBody, fromReport, mergeDraft, toBody, type TripDraft } from './draft'

const TYPING_MS = 700

export interface DraftState {
  draft: TripDraft
  /** Запись сохраняется сама: сначала на телефон, затем на сервер, когда есть связь. typing - ждать конца набора. */
  update: (change: (d: TripDraft) => TripDraft, opts?: { typing?: boolean }) => void
  /** Дождаться, пока всё набранное уйдёт (перед фото и чатом). */
  flush: () => Promise<void>
  submit: () => Promise<void>
  submitting: boolean
  /** Черновик или сдача ждут связи. */
  waiting: 'draft' | 'submit' | null
}

/** Черновик отчёта водителя. Путь один - очередь на телефоне: связь пропала, приложение закрыли - запись цела. */
export function useTripDraft(tripId: number, data: DriverReportData, queued?: ReportDraft): DraftState {
  const { session } = useSession()
  const offline = useOffline()
  const { report } = data
  const userId = session?.user.id ?? 0
  const [draft, setDraft] = useState<TripDraft>(() => (queued ? fromBody(queued, report) : fromReport(report)))
  const [unsaved, setUnsaved] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [seen, setSeen] = useState(report.updated_at)
  const latest = useRef(draft)
  const timer = useRef<number | undefined>(undefined)
  const mine = offline.items.find((i) => i.kind === 'report' && i.tripId === tripId)
  // сервер изменил отчёт (фото прочитано, ушла очередь): набранное остаётся, строки листа вливаются
  if (report.updated_at !== seen) {
    setSeen(report.updated_at)
    setDraft(unsaved > 0 || mine ? mergeDraft(draft, report) : fromReport(report))
  }
  useEffect(() => { latest.current = draft }, [draft])

  const { refresh, sync } = offline
  const persist = useCallback(async (submit: boolean) => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    try {
      await enqueueReport(userId, tripId, report.trip_number, toBody(latest.current), submit)
      await refresh()
    } finally {
      setUnsaved((n) => Math.max(n - 1, 0))
    }
    await sync()
  }, [userId, tripId, report.trip_number, refresh, sync])

  const update = useCallback<DraftState['update']>((change, opts) => {
    const next = change(latest.current)
    latest.current = next
    setDraft(next)
    if (timer.current === undefined) setUnsaved((n) => n + 1)
    window.clearTimeout(timer.current)
    if (opts?.typing) timer.current = window.setTimeout(() => { void persist(false) }, TYPING_MS)
    else void persist(false)
  }, [persist])

  const flush = useCallback(async () => {
    if (timer.current !== undefined) await persist(false)
    else await sync()
  }, [persist, sync])
  // ушли со страницы, не дождавшись конца набора: сохраняем сразу
  const leave = useRef(flush)
  useEffect(() => { leave.current = flush }, [flush])
  useEffect(() => () => { if (timer.current !== undefined) void leave.current() }, [])

  const submit = useCallback(async () => {
    setSubmitting(true)
    if (timer.current === undefined) setUnsaved((n) => n + 1)
    try { await persist(true) } finally { setSubmitting(false) }
  }, [persist])

  return {
    draft, update, flush, submit, submitting,
    waiting: mine && !mine.error && !offline.syncing ? (mine.kind === 'report' && mine.submit ? 'submit' : 'draft') : null,
  }
}
