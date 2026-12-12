import { Navigate, useLocation, useParams } from 'react-router'
import { invoiceFormQuery } from './invoiceFormParam'

/**
 * Старые адреса формы счёта: /finance/invoices/new (?direction=, ?order=, ?trip=) и /finance/invoices/:id/edit.
 * Теперь счёт создаётся и правится в окне: отправляем на список или карточку с открытым окном.
 */
export function InvoiceFormPage() {
  const params = useParams()
  const { search } = useLocation()
  if (params.id !== undefined) {
    const id = /^\d{1,12}$/.test(params.id) ? Number(params.id) : null
    if (id === null) return <Navigate to="/finance?tab=invoices" replace />
    return <Navigate to={`/finance/invoices/${String(id)}?${invoiceFormQuery({ mode: 'edit', id }).toString()}`} replace />
  }
  const old = new URLSearchParams(search)
  const num = (key: string) => (/^\d{1,12}$/.test(old.get(key) ?? '') ? Number(old.get(key)) : null)
  const q = invoiceFormQuery({ mode: 'new', direction: old.get('direction') === 'in' ? 'in' : 'out', orderId: num('order'), tripId: num('trip') })
  q.set('tab', 'invoices')
  return <Navigate to={`/finance?${q.toString()}`} replace />
}
