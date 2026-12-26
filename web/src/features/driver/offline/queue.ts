import { ApiError } from '../../../shared/api/errors'
import { getDriverReportForm, saveDriverReport, submitDriverReport, uploadReportDocument } from '../../reports/api'
import { sendDriverReport } from '../api'
import type { ReportDraft } from '../../reports/api'
import { allItems, deleteItem, newId, putItem, type QueueItem } from './store'

export const isOffline = (error: unknown): boolean => error instanceof ApiError && (error.status === 0 || error.status >= 502)

/** Отчёт по рейсу: в очереди хранится последнее состояние формы; новая правка заменяет прежнюю, «отправить» не теряется. */
export async function enqueueReport(userId: number, tripId: number, tripNumber: string, draft: ReportDraft, submit: boolean): Promise<void> {
  const prev = (await allItems(userId)).find((i) => i.kind === 'report' && i.tripId === tripId)
  await putItem({
    id: prev?.id ?? newId(), userId, createdAt: prev?.createdAt ?? Date.now(), attempts: 0,
    kind: 'report', tripId, tripNumber, draft, rev: newId(),
    // сдача, которую сервер отклонил, после правки снова черновик: водитель сдаст ещё раз сам
    submit: submit || (prev?.kind === 'report' && prev.submit && !prev.error),
  })
}

export async function enqueuePhoto(userId: number, blob: Blob, name: string, docType: string, tripId: number | null): Promise<void> {
  await putItem({ id: newId(), userId, createdAt: Date.now(), attempts: 0, kind: 'photo', tripId, docType, name, blob })
}

/** Фото листа или чека в отчёт по рейсу без связи: уйдёт само. id - та же метка, что у первой попытки:
 * если сервер фото принял, а ответ потерялся, второго документа не будет. */
export async function enqueueReportPhoto(userId: number, tripId: number, blob: Blob, name: string, docType: string, id: string): Promise<void> {
  await putItem({ id, userId, createdAt: Date.now(), attempts: 0, kind: 'reportPhoto', tripId, docType, name, blob })
}

/** Черновик ушёл на сервер напрямую: сохранённый на телефоне старый больше не нужен. */
export async function discardQueuedReport(userId: number, tripId: number): Promise<void> {
  for (const item of await allItems(userId)) {
    if (item.kind === 'report' && item.tripId === tripId) await deleteItem(item.id)
  }
}

export const queuedReport = async (userId: number, tripId: number) =>
  (await allItems(userId)).find((i): i is Extract<QueueItem, { kind: 'report' }> => i.kind === 'report' && i.tripId === tripId)

async function sendOne(item: QueueItem): Promise<void> {
  if (item.kind === 'reportPhoto') {
    await uploadReportDocument(item.tripId, item.blob, item.name, item.docType, item.id)
    return
  }
  if (item.kind === 'photo') {
    // id элемента служит меткой отправки: если ответ потерялся, повтор не создаст второй документ
    await sendDriverReport(item.blob, item.name, item.docType, item.tripId, item.id)
    return
  }
  try {
    if (item.submit) await submitDriverReport(item.tripId, item.draft)
    else await saveDriverReport(item.tripId, item.draft)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) throw error
    // отчёт уже подан раньше (ответ потерялся) - повторять нечего
    const state = await getDriverReportForm(item.tripId).then((d) => d.report.status).catch(() => null)
    if (state === 'submitted' || state === 'accepted') return
    throw error
  }
}

/** Пока отправлялось, водитель мог дописать отчёт: новую правку не трогаем, она уйдёт следующей. */
async function isLatest(item: QueueItem): Promise<boolean> {
  const now = (await allItems(item.userId)).find((i) => i.id === item.id)
  return now !== undefined && (now.kind !== 'report' || item.kind !== 'report' || now.rev === item.rev)
}

const MAX_500 = 5

export interface FlushResult { sent: number; failed: number; pending: number; offline: boolean }

/** Отправляет очередь по порядку. Нет связи - останавливается, всё остаётся; отказ сервера помечает элемент ошибкой. */
export async function flushQueue(userId: number): Promise<FlushResult> {
  let sent = 0
  let failed = 0
  let offline = false
  const stuck = new Set<number | null>() // рейсы, где сервер споткнулся: сдача не должна обогнать своё фото
  for (const item of await allItems(userId)) {
    if (item.error || (item.tripId !== null && stuck.has(item.tripId))) continue
    try {
      await sendOne(item)
      if (await isLatest(item)) await deleteItem(item.id)
      sent += 1
    } catch (error) {
      const status = error instanceof ApiError ? error.status : -1
      // нет связи, закончился вход или сервер просит подождать: вся очередь ждёт следующей попытки
      if (isOffline(error) || status === 401 || status === 429) { offline = isOffline(error); if (await isLatest(item)) await putItem({ ...item, attempts: item.attempts + 1 }); break }
      // сбой на одной записи не держит остальные; после нескольких попыток водитель видит её отдельно
      if (status >= 500 && item.attempts + 1 < MAX_500) { stuck.add(item.tripId); if (await isLatest(item)) await putItem({ ...item, attempts: item.attempts + 1 }); continue }
      failed += 1
      if (await isLatest(item)) await putItem({ ...item, attempts: item.attempts + 1, error: error instanceof ApiError ? error.detail || error.code : 'error' })
    }
  }
  const pending = (await allItems(userId)).filter((i) => !i.error).length
  return { sent, failed, pending, offline }
}

export const listQueue = allItems
export const discardItem = deleteItem
export const retryItem = async (item: QueueItem) => { await putItem({ ...item, error: undefined }) }
