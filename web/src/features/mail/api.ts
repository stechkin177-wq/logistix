import { api } from '../../shared/api/client'
import type { Paginated } from '../../shared/ui/Pagination'
import type { MailAccount, MailAccountForm, MailAttachmentRef, MailCompose, MailMessage, MailRecipients, MailStatus, MailTemplate } from './types'

export const getMailStatus = (signal?: AbortSignal) => api.get<MailStatus>('/mail/status/', undefined, { signal })
export const listMailAccounts = (signal?: AbortSignal) => api.get<MailAccount[]>('/mail/accounts/', undefined, { signal })
export const createMailAccount = (body: MailAccountForm) => api.post<MailAccount>('/mail/accounts/', body)
export const updateMailAccount = (id: number, body: Partial<MailAccountForm>) => api.patch<MailAccount>(`/mail/accounts/${String(id)}/`, body)
export const deleteMailAccount = (id: number) => api.delete(`/mail/accounts/${String(id)}/`)
export const testMailAccount = (id: number) => api.post<{ state: string; error: string; to: string }>(`/mail/accounts/${String(id)}/test/`, {})
export const getMailRecipients = (ctx: { order?: number; trip?: number; client?: number; carrier?: number; document?: number }, signal?: AbortSignal) =>
  api.get<MailRecipients>('/mail/recipients/', ctx, { signal })
export const uploadMailFile = (file: File) => {
  const form = new FormData()
  form.append('file', file)
  return api.upload<MailAttachmentRef>('/mail/uploads/', form)
}
export const deleteMailUpload = (id: number) => api.delete(`/mail/uploads/${String(id)}/`)
export const listMailAuthors = (signal?: AbortSignal) => api.get<{ id: number; name: string }[]>('/mail/messages/authors/', undefined, { signal })

export const listMailTemplates = (signal?: AbortSignal) => api.get<MailTemplate[]>('/mail/templates/', undefined, { signal })
export const createMailTemplate = (body: Omit<MailTemplate, 'id'>) => api.post<MailTemplate>('/mail/templates/', body)
export const updateMailTemplate = (id: number, body: Partial<Omit<MailTemplate, 'id'>>) =>
  api.patch<MailTemplate>(`/mail/templates/${String(id)}/`, body)
export const deleteMailTemplate = (id: number) => api.delete(`/mail/templates/${String(id)}/`)
export const renderMailTemplate = (id: number, ctx: { order?: number; trip?: number; client?: number; carrier?: number; invoice?: number }) =>
  api.post<{ subject: string; body: string }>(`/mail/templates/${String(id)}/render/`, ctx)

export interface MailFilters { page: number; q?: string; state?: string; order?: number; trip?: number; client?: number; carrier?: number; author?: number }
export const listMailMessages = (f: MailFilters, signal?: AbortSignal) =>
  api.get<Paginated<MailMessage>>(
    '/mail/messages/',
    { page: f.page, q: f.q || undefined, state: f.state || undefined, order: f.order, trip: f.trip, client: f.client, carrier: f.carrier, author: f.author },
    { signal },
  )
export const sendMail = (body: MailCompose) => api.post<MailMessage>('/mail/messages/', body)
export const resendMail = (id: number) => api.post<MailMessage>(`/mail/messages/${String(id)}/send/`, {})

export const getDocumentSends = (ids: number[], signal?: AbortSignal) =>
  api.get<Record<string, string>>('/mail/document-sends/', { documents: ids.join(',') }, { signal })
