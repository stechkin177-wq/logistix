import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createAccount, createContract, deleteAccount, deleteContract, listAccounts, listContracts, updateAccount, updateContract,
} from './api'
import type { AccountOwner, BankAccountPayload, ContractPayload, PartyOwner } from './types'

export function useContracts(owner: PartyOwner | null, enabled = true) {
  return useQuery({
    queryKey: ['contracts', owner],
    queryFn: ({ signal }) => listContracts(owner as PartyOwner, signal),
    enabled: enabled && owner !== null,
  })
}

/** Договоры меняют и карточку стороны (счётчики), и выбор в заказах/рейсах. */
function useInvalidateContracts() {
  const qc = useQueryClient()
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['contracts'] }), qc.invalidateQueries({ queryKey: ['orders'] }), qc.invalidateQueries({ queryKey: ['trips'] }), qc.invalidateQueries({ queryKey: ['clients'] }), qc.invalidateQueries({ queryKey: ['carriers'] })])
}

export function useSaveContract() {
  const invalidate = useInvalidateContracts()
  return useMutation({
    meta: { toast: (_d, v: { id: number | null }) => (v.id === null ? 'toasts.contracts.contract.created' : 'toasts.contracts.contract.saved') },
    mutationFn: ({ id, body }: { id: number | null; body: ContractPayload }) => (id === null ? createContract(body) : updateContract(id, body)),
    onSuccess: invalidate,
  })
}

export function useDeleteContract() {
  const invalidate = useInvalidateContracts()
  return useMutation({ meta: { toast: 'toasts.contracts.contractDeleted', trash: true }, mutationFn: (id: number) => deleteContract(id), onSuccess: invalidate })
}

export function useAccounts(owner: AccountOwner | null) {
  return useQuery({
    queryKey: ['bank-accounts', owner],
    queryFn: ({ signal }) => listAccounts(owner as AccountOwner, signal),
    enabled: owner !== null,
  })
}

const MIRROR_KEY: Record<AccountOwner['kind'], string[]> = {
  client: ['clients'],
  carrier: ['carriers'],
  legal_entity: ['company', 'legal-entity'],
}

/** Счета меняют зеркало bank/iban в карточке владельца (сторона или реквизиты компании): обновляем и её. */
function useInvalidateAccounts(owner: AccountOwner) {
  const qc = useQueryClient()
  return () => Promise.all([qc.invalidateQueries({ queryKey: ['bank-accounts'] }), qc.invalidateQueries({ queryKey: MIRROR_KEY[owner.kind] })])
}

export function useSaveAccount(owner: AccountOwner) {
  const invalidate = useInvalidateAccounts(owner)
  return useMutation({
    meta: { toast: (_d, v: { id: number | null }) => (v.id === null ? 'toasts.contracts.account.created' : 'toasts.contracts.account.saved') },
    mutationFn: ({ id, body }: { id: number | null; body: BankAccountPayload }) => (id === null ? createAccount(body) : updateAccount(id, body)),
    onSuccess: invalidate,
  })
}

export function useDeleteAccount(owner: AccountOwner) {
  const invalidate = useInvalidateAccounts(owner)
  return useMutation({ meta: { toast: 'toasts.contracts.accountDeleted' }, mutationFn: (id: number) => deleteAccount(id), onSuccess: invalidate })
}
