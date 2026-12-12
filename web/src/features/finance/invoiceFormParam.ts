import { useSearchParams } from 'react-router'
import type { InvoiceFormTarget } from './InvoiceFormDialog'

const KEYS = ['invoiceForm', 'invoiceDirection', 'invoiceOrder', 'invoiceTrip', 'invoiceId'] as const
const num = (value: string | null) => (/^\d{1,12}$/.test(value ?? '') ? Number(value) : null)

/** Параметры адреса окна счёта: ?invoiceForm=new[&invoiceDirection=in&invoiceOrder=5&invoiceTrip=7] или ?invoiceForm=edit&invoiceId=9. */
export function invoiceFormQuery(target: InvoiceFormTarget): URLSearchParams {
  const q = new URLSearchParams()
  if (target.mode === 'edit') {
    q.set('invoiceForm', 'edit')
    q.set('invoiceId', String(target.id))
    return q
  }
  q.set('invoiceForm', 'new')
  if (target.direction === 'in') q.set('invoiceDirection', 'in')
  if (target.orderId !== null) q.set('invoiceOrder', String(target.orderId))
  if (target.tripId !== null) q.set('invoiceTrip', String(target.tripId))
  return q
}

export function parseInvoiceFormTarget(search: URLSearchParams): InvoiceFormTarget | null {
  const mode = search.get('invoiceForm')
  if (mode === 'edit') {
    const id = num(search.get('invoiceId'))
    return id === null ? null : { mode: 'edit', id }
  }
  if (mode === 'new') {
    return { mode: 'new', direction: search.get('invoiceDirection') === 'in' ? 'in' : 'out', orderId: num(search.get('invoiceOrder')), tripId: num(search.get('invoiceTrip')) }
  }
  return null
}

/** Состояние окна счёта в адресе страницы: обновление страницы и ссылка сохраняют открытое окно. */
export function useInvoiceFormParam() {
  const [search, setSearch] = useSearchParams()
  const target = parseInvoiceFormTarget(search)
  const open = (next: InvoiceFormTarget) => {
    setSearch((prev) => {
      const q = new URLSearchParams(prev)
      for (const key of KEYS) q.delete(key)
      invoiceFormQuery(next).forEach((value, key) => { q.set(key, value) })
      return q
    }, { replace: true })
  }
  const close = () => {
    setSearch((prev) => {
      const q = new URLSearchParams(prev)
      for (const key of KEYS) q.delete(key)
      return q
    }, { replace: true })
  }
  return { target, open, close }
}
