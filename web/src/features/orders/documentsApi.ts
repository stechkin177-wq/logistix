import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../shared/api/client'
import type { Paginated } from '../../shared/ui/Pagination'
import type { Contract } from '../contracts/types'
import type { DocumentKind } from '../documents/types'

/** Строка вкладки «Документы» заказа: документ контрагента, привязанный к заказу. */
export interface OrderDocument extends Contract {
  order: number
  /** Вид выданного по шаблону документа; null у загруженного файла. */
  document_kind: DocumentKind | null
  /** Текст документа можно править в редакторе. */
  editable: boolean
  /** Есть «Пересоздать по шаблону с текущими данными». */
  regenerable: boolean
  trip: number | null
}

/** Поля формы «Новый документ» / «Атрибуты документа». */
export interface OrderDocumentPayload {
  order?: number
  source?: 'template' | 'file'
  template?: number | null
  trip?: number | null
  doc_type?: number | null
  status?: number | null
  number?: string
  date?: string
  valid_until?: string | null
  title?: string
  comment?: string
  currency?: string
  is_default?: boolean
}

const BASE = '/order-documents/'

export const listOrderDocuments = (order: number, signal?: AbortSignal) =>
  api.get<Paginated<OrderDocument>>(BASE, { order, page_size: 100 }, { signal })

function toForm(body: OrderDocumentPayload, file: File | null): FormData {
  const form = new FormData()
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null) continue
    form.append(key, typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value))
  }
  if (file) form.append('file', file)
  return form
}

export const createOrderDocument = (body: OrderDocumentPayload, file: File | null) =>
  file ? api.upload<OrderDocument>(BASE, toForm(body, file)) : api.post<OrderDocument>(BASE, body)
export const updateOrderDocument = (id: number, body: OrderDocumentPayload) => api.patch<OrderDocument>(`${BASE}${String(id)}/`, body)
export const deleteOrderDocument = (id: number) => api.delete(`${BASE}${String(id)}/`)
export const regenerateOrderDocument = (id: number) => api.post<OrderDocument>(`${BASE}${String(id)}/regenerate/`, {})
export const downloadOrderDocumentFile = (id: number) => api.download(`${BASE}${String(id)}/file/`)

/** Проверка валюты документа: у кого из сторон нет счёта в этой валюте и нет ли курса для пересчёта сумм. */
export interface CurrencyCheck {
  currency: string
  missing: { role: 'company' | 'client' | 'carrier'; name: string }[]
  rate_missing: boolean
}

export const useCurrencyCheck = (order: number, currency: string, trip: string, enabled: boolean) =>
  useQuery({
    queryKey: ['order-documents', 'currency-check', order, currency, trip],
    queryFn: ({ signal }) => api.get<CurrencyCheck>(`${BASE}currency-check/`, { order, currency, ...(trip ? { trip } : {}) }, { signal }),
    enabled: enabled && currency !== '',
    staleTime: 30_000,
  })

const key = (order: number) => ['order-documents', order]

export function useOrderDocuments(order: number, enabled = true) {
  return useQuery({ queryKey: key(order), queryFn: ({ signal }) => listOrderDocuments(order, signal), enabled })
}

/** После любой правки: список документов заказа, журнал документов и корзина читаются заново. */
export function useRefreshOrderDocuments(order: number) {
  const qc = useQueryClient()
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: key(order) }),
    qc.invalidateQueries({ queryKey: ['documents', 'issued'] }),
    qc.invalidateQueries({ queryKey: ['trash'] }),
  ])
}

export function useSaveOrderDocument(order: number) {
  const refresh = useRefreshOrderDocuments(order)
  return useMutation({
    mutationFn: ({ id, body, file }: { id: number | null; body: OrderDocumentPayload; file?: File | null }) =>
      id === null ? createOrderDocument({ ...body, order }, file ?? null) : updateOrderDocument(id, body),
    onSuccess: refresh,
  })
}

export function useDeleteOrderDocument(order: number) {
  const refresh = useRefreshOrderDocuments(order)
  return useMutation({ mutationFn: (id: number) => deleteOrderDocument(id), onSuccess: refresh })
}

export function useRegenerateOrderDocument(order: number) {
  const refresh = useRefreshOrderDocuments(order)
  return useMutation({ mutationFn: (id: number) => regenerateOrderDocument(id), onSuccess: refresh })
}
