import { useSession } from '../../shared/auth/useSession'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addPayment, cancelInvoice, createInvoice, createRate, createTripExpense, deleteInvoice, deletePayment, deleteRate,
  getFinanceSummary, getInvoice, getInvoiceOptions, getTripExpense, issueInvoice, listDebts, listInvoicePayments, listInvoices,
  listOperations, listPayments, listRates, listReconcile, requestNbrkRates, updateInvoice, updateRate,
} from './api'
import type { InvoiceListFilters, InvoicePayload, OperationsFilters, PaymentPayload, PaymentsFilters, RateFilters, RatePayload, ReconcileFilters } from './types'

/** Любое изменение финансов обновляет счета, оплаты, долги, операции, сводку и заказы (блок «Счета и оплаты»). */
function useInvalidateFinance() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['finance'] }),
      qc.invalidateQueries({ queryKey: ['orders'] }),
      qc.invalidateQueries({ queryKey: ['dashboard'] }),
    ])
}

export function useRates(filters: RateFilters) {
  return useQuery({
    queryKey: ['finance', 'rates', filters],
    queryFn: ({ signal }) => listRates(filters, signal),
    placeholderData: keepPreviousData,
  })
}

export function useSaveRate() {
  const invalidate = useInvalidateFinance()
  return useMutation({
    meta: { toast: (_d, v: { id: number | null }) => (v.id === null ? 'toasts.finance.rate.created' : 'toasts.finance.rate.saved') },
    mutationFn: ({ id, body }: { id: number | null; body: RatePayload }) => (id === null ? createRate(body) : updateRate(id, body)),
    onSuccess: invalidate,
  })
}

export function useNbrkRates() {
  const invalidate = useInvalidateFinance()
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: 'toasts.finance.rateNbrk' },
    mutationFn: requestNbrkRates,
    onSuccess: async () => {
      await invalidate()
      await qc.invalidateQueries({ queryKey: ['handbooks', 'currency'] }) // юань мог добавиться в справочник
    },
  })
}

export function useDeleteRate() {
  const invalidate = useInvalidateFinance()
  return useMutation({ meta: { toast: 'toasts.finance.rateDeleted' }, mutationFn: (id: number) => deleteRate(id), onSuccess: invalidate })
}

export function useInvoices(filters: InvoiceListFilters, enabled = true) {
  return useQuery({
    queryKey: ['finance', 'invoices', 'list', filters],
    queryFn: ({ signal }) => listInvoices(filters, signal),
    placeholderData: keepPreviousData,
    enabled,
  })
}

/** Счета, которые система подготовила после рейсов и которые ждут отправки клиенту. */
export function useReadyInvoices(pageSize = 100) {
  const { hasModule, hasPermission } = useSession()
  return useInvoices({ direction: 'out', status: 'draft', client: null, carrier: null, order: null, date_from: '', date_to: '', search: '', page: 1, pageSize }, hasModule('finance') && hasPermission('finance.view'))
}

export function useInvoice(id: number | null) {
  return useQuery({
    queryKey: ['finance', 'invoices', 'detail', id],
    queryFn: ({ signal }) => getInvoice(id ?? 0, signal),
    enabled: id !== null,
  })
}

export function useSaveInvoice() {
  const invalidate = useInvalidateFinance()
  return useMutation({
    meta: { toast: (_d, v: { id: number | null }) => (v.id === null ? 'toasts.finance.invoice.created' : 'toasts.finance.invoice.saved') },
    mutationFn: ({ id, body }: { id: number | null; body: InvoicePayload }) => (id === null ? createInvoice(body) : updateInvoice(id, body)),
    onSuccess: invalidate,
  })
}

export function useDeleteInvoice() {
  const invalidate = useInvalidateFinance()
  return useMutation({ meta: { toast: 'toasts.finance.invoiceDeleted' }, mutationFn: (id: number) => deleteInvoice(id), onSuccess: invalidate })
}

export function useIssueInvoice() {
  const invalidate = useInvalidateFinance()
  return useMutation({
    meta: { toast: 'toasts.finance.invoiceIssued' },
    mutationFn: ({ id, overrideReason }: { id: number; overrideReason?: string }) => issueInvoice(id, overrideReason),
    onSuccess: invalidate,
  })
}

export function useCancelInvoice() {
  const invalidate = useInvalidateFinance()
  return useMutation({ meta: { toast: 'toasts.finance.invoiceCancelled' }, mutationFn: (id: number) => cancelInvoice(id), onSuccess: invalidate })
}

export function useInvoicePayments(invoiceId: number | null) {
  return useQuery({
    queryKey: ['finance', 'invoices', 'payments', invoiceId],
    queryFn: ({ signal }) => listInvoicePayments(invoiceId ?? 0, signal),
    enabled: invoiceId !== null,
  })
}

export function useAddPayment() {
  const invalidate = useInvalidateFinance()
  return useMutation({
    meta: { toast: 'toasts.finance.paymentAdded' },
    mutationFn: ({ invoiceId, body }: { invoiceId: number; body: PaymentPayload }) => addPayment(invoiceId, body),
    onSuccess: invalidate,
  })
}

export function usePayments(filters: PaymentsFilters) {
  return useQuery({
    queryKey: ['finance', 'payments', filters],
    queryFn: ({ signal }) => listPayments(filters, signal),
    placeholderData: keepPreviousData,
  })
}

export function useDeletePayment() {
  const invalidate = useInvalidateFinance()
  return useMutation({ meta: { toast: 'toasts.finance.paymentDeleted', trash: true }, mutationFn: (id: number) => deletePayment(id), onSuccess: invalidate })
}

export function useOperations(filters: OperationsFilters) {
  return useQuery({
    queryKey: ['finance', 'operations', filters],
    queryFn: ({ signal }) => listOperations(filters, signal),
    placeholderData: keepPreviousData,
  })
}

export function useDebts(kind: 'clients' | 'carriers', enabled = true) {
  return useQuery({ queryKey: ['finance', 'debts', kind], queryFn: ({ signal }) => listDebts(kind, signal), enabled })
}

/** Сводка финансов за период (query: date_from/date_to); без него - текущий месяц. */
export function useFinanceSummary(enabled = true, query?: Record<string, string>) {
  return useQuery({ queryKey: ['finance', 'summary', query ?? null], queryFn: ({ signal }) => getFinanceSummary(query, signal), enabled })
}

export function useTripExpense(tripId: number | null) {
  return useQuery({
    queryKey: ['finance', 'trip-expense', tripId],
    queryFn: ({ signal }) => getTripExpense(tripId ?? 0, signal),
    enabled: tripId !== null,
  })
}

export function useCreateTripExpense() {
  const invalidate = useInvalidateFinance()
  return useMutation({
    meta: { toast: 'toasts.finance.tripExpenseAdded' },
    mutationFn: ({ tripId, allocations }: { tripId: number; allocations: { order_id: number; amount: string }[] }) =>
      createTripExpense(tripId, allocations),
    onSuccess: invalidate,
  })
}

export function useInvoiceOptions() {
  return useQuery({ queryKey: ['finance', 'invoice-options'], queryFn: ({ signal }) => getInvoiceOptions(signal), staleTime: 5 * 60_000 })
}

export function useReconcile(filters: ReconcileFilters) {
  return useQuery({
    queryKey: ['finance', 'reconcile', filters],
    queryFn: ({ signal }) => listReconcile(filters, signal),
    placeholderData: keepPreviousData,
  })
}
