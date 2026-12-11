import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../shared/auth/useSession'
import {
  createMailAccount, createMailTemplate, deleteMailAccount, deleteMailTemplate, getDocumentSends, getMailRecipients, getMailStatus, listMailAccounts,
  listMailAuthors, listMailMessages, listMailTemplates, resendMail, sendMail, testMailAccount, updateMailAccount, updateMailTemplate,
  type MailFilters,
} from './api'

/** Можно ли писать письма: есть право отправки и ящик компании настроен. */
export function useMailStatus() {
  const { hasPermission } = useSession()
  const allowed = hasPermission('mail.send')
  const q = useQuery({ queryKey: ['mail', 'status'], queryFn: ({ signal }) => getMailStatus(signal), enabled: allowed, staleTime: 60_000 })
  return { allowed, configured: q.data?.configured ?? false, accounts: q.data?.accounts ?? [], loading: q.isPending && allowed }
}

/** Ограничение роли «видеть только свои письма» (в списке нет фильтра по автору). */
export const useMailOwnOnly = () => useSession().hasPermission('mail.own_only')

export const useMailAccounts = () => useQuery({ queryKey: ['mail', 'accounts'], queryFn: ({ signal }) => listMailAccounts(signal) })
export const useMailAuthors = (enabled: boolean) =>
  useQuery({ queryKey: ['mail', 'authors'], queryFn: ({ signal }) => listMailAuthors(signal), enabled, staleTime: 60_000 })
/** Адреса контрагента для письма (основной контакт первым). */
export const useMailRecipients = (ctx: { order?: number; trip?: number; client?: number; carrier?: number; document?: number }, enabled: boolean) =>
  useQuery({ queryKey: ['mail', 'recipients', ctx], queryFn: ({ signal }) => getMailRecipients(ctx, signal), enabled, staleTime: 30_000 })
export const useMailTemplates = (enabled = true) =>
  useQuery({ queryKey: ['mail', 'templates'], queryFn: ({ signal }) => listMailTemplates(signal), enabled })
export const useMailMessages = (f: MailFilters) =>
  useQuery({ queryKey: ['mail', 'messages', f], queryFn: ({ signal }) => listMailMessages(f, signal), placeholderData: keepPreviousData })

function useInvalidateMail() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['mail'] })
}

export function useCreateMailAccount() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.accountCreated' }, mutationFn: createMailAccount, onSuccess: invalidate })
}
export function useUpdateMailAccount() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.accountSaved' }, mutationFn: ({ id, body }: { id: number; body: Parameters<typeof updateMailAccount>[1] }) => updateMailAccount(id, body), onSuccess: invalidate })
}
export function useDeleteMailAccount() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.accountDeleted' }, mutationFn: deleteMailAccount, onSuccess: invalidate })
}
export const useTestMailAccount = () => useMutation({ mutationFn: testMailAccount })
export function useSendMail() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.sent' }, mutationFn: sendMail, onSuccess: invalidate })
}
export function useResendMail() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.resent' }, mutationFn: resendMail, onSuccess: invalidate })
}
export function useCreateMailTemplate() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.templateCreated' }, mutationFn: createMailTemplate, onSuccess: invalidate })
}
export function useUpdateMailTemplate() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.templateSaved' }, mutationFn: ({ id, body }: { id: number; body: Parameters<typeof updateMailTemplate>[1] }) => updateMailTemplate(id, body), onSuccess: invalidate })
}
export function useDeleteMailTemplate() {
  const invalidate = useInvalidateMail()
  return useMutation({ meta: { toast: 'toasts.mail.templateDeleted' }, mutationFn: deleteMailTemplate, onSuccess: invalidate })
}

/** Когда документы уходили письмом ({id: дата}); без права просмотра почты запрос не делается. */
export function useDocumentSends(ids: number[]) {
  const { hasPermission } = useSession()
  return useQuery({
    queryKey: ['mail', 'document-sends', ids],
    queryFn: ({ signal }) => getDocumentSends(ids, signal),
    enabled: ids.length > 0 && hasPermission('mail.view'),
    staleTime: 30_000,
  })
}
