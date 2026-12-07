import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { IconButton } from '../../shared/ui/IconButton'
import { Paperclip, X } from '../../shared/ui/icons'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { deleteMailUpload, renderMailTemplate, uploadMailFile } from './api'
import { useMailRecipients, useMailStatus, useMailTemplates, useSendMail } from './hooks'
import { MailEditor } from './MailEditor'
import { formatSize, signatureHtml, splitAddresses, swapSignature, textToHtml } from './mailText'
import type { MailAttachmentRef, MailContext } from './types'

/** Новое письмо: от кого, получатели (копии за кнопкой), шаблон, текст с оформлением, файлы; отправка или черновик. */
export function ComposeMailDialog({
  context, defaults, attachments, onClose,
}: {
  context?: MailContext
  /** Тема и текст по умолчанию (например, при отправке счёта). */
  defaults?: { subject?: string; body?: string }
  /** Выданные документы-вложения. */
  attachments?: { id: number; name: string }[]
  onClose: () => void
}) {
  const { t } = useTranslation()
  const send = useSendMail()
  const templates = useMailTemplates()
  const status = useMailStatus()
  const senders = status.accounts
  const initialSender = senders.find((a) => a.is_default) ?? senders[0]
  const [accountId, setAccountId] = useState<number | null>(initialSender?.id ?? null)
  const sender = senders.find((a) => a.id === accountId)
  const [toInput, setToInput] = useState<string | null>(null)
  const [cc, setCc] = useState('')
  const [bcc, setBcc] = useState('')
  const [copies, setCopies] = useState(false)
  const [subject, setSubject] = useState(defaults?.subject ?? '')
  const [html, setHtml] = useState(() => textToHtml(defaults?.body ?? '') + signatureHtml(initialSender?.signature ?? ''))
  const [files, setFiles] = useState<MailAttachmentRef[]>([])
  const [uploading, setUploading] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const sent = useRef(false)

  // адреса контрагента подставляются, пока пользователь сам ничего не ввёл
  const wantsRecipients = !context?.to && !!(context?.client || context?.carrier || context?.order || context?.trip || context?.document)
  const recipients = useMailRecipients({ order: context?.order, trip: context?.trip, client: context?.client, carrier: context?.carrier, document: context?.document }, wantsRecipients)
  const to = toInput ?? context?.to ?? recipients.data?.to.join(', ') ?? ''

  const changeSender = (value: string) => {
    const next = senders.find((a) => a.id === Number(value))
    if (!next) return
    setHtml((h) => swapSignature(h, sender?.signature ?? '', next.signature))
    setAccountId(next.id)
  }
  const submit = (asDraft: boolean) => {
    send.mutate(
      {
        to: splitAddresses(to), cc: splitAddresses(cc), bcc: splitAddresses(bcc), subject: subject.trim(), body: '', body_html: html,
        account: accountId, order: context?.order, trip: context?.trip, client: context?.client, carrier: context?.carrier, send: !asDraft,
        ...(attachments && attachments.length > 0 ? { attachments: attachments.map((a) => a.id) } : {}),
        ...(files.length > 0 ? { files: files.map((f) => f.id) } : {}),
      },
      { onSuccess: () => { sent.current = true; onClose() } },
    )
  }
  const close = () => {
    // загруженные, но не отправленные файлы убираем с сервера
    if (!sent.current) files.forEach((f) => { void deleteMailUpload(f.id).catch(() => undefined) })
    onClose()
  }
  const applyTemplate = (id: string) => {
    if (!id) return
    setTemplateError(null)
    renderMailTemplate(Number(id), { order: context?.order, trip: context?.trip, client: context?.client, carrier: context?.carrier, invoice: context?.invoice })
      .then((r) => { setSubject(r.subject); setHtml(textToHtml(r.body) + signatureHtml(sender?.signature ?? '')) })
      .catch((e: unknown) => { setTemplateError(errorMessage(e, t)) })
  }
  const pickFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return
    setFileError(null)
    setUploading(true)
    for (const file of Array.from(list)) {
      try {
        const att = await uploadMailFile(file)
        setFiles((f) => [...f, att])
      } catch (e) {
        setFileError(errorMessage(e, t))
      }
    }
    setUploading(false)
    if (picker.current) picker.current.value = ''
  }
  const removeFile = (f: MailAttachmentRef) => {
    setFiles((list) => list.filter((x) => x.id !== f.id))
    void deleteMailUpload(f.id).catch(() => undefined)
  }
  const busy = send.isPending || uploading
  const ready = splitAddresses(to).length > 0 && subject.trim().length > 0
  return (
    <Dialog
      open
      title={t('mail.composeTitle')}
      onClose={close}
      busy={busy}
      footer={
        <>
          <Button onClick={close} disabled={busy}>{t('common.cancel')}</Button>
          <Button onClick={() => { submit(true) }} disabled={busy || !ready}>{t('mail.saveDraft')}</Button>
          <Button variant="primary" onClick={() => { submit(false) }} disabled={busy || !ready}>{send.isPending ? t('mail.sending') : t('mail.send')}</Button>
        </>
      }
    >
      <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); if (ready) submit(false) }}>
        {send.isError ? <Banner kind="error">{errorMessage(send.error, t)}</Banner> : null}
        {templateError ? <Banner kind="error">{templateError}</Banner> : null}
        {senders.length > 1 ? (
          <Select label={t('mail.from')} value={accountId === null ? '' : String(accountId)} options={senders.map((a) => ({ value: String(a.id), label: a.name ? `${a.name} (${a.from_email})` : a.from_email }))} onChange={changeSender} />
        ) : sender ? (
          <p className="text-sm text-muted">{t('mail.fromLine')}: {sender.from_email}</p>
        ) : null}
        <div className="space-y-1">
          <TextField label={t('mail.to')} required value={to} placeholder="name@company.kz" onChange={(e) => { setToInput(e.target.value) }} hint={t('mail.addressesHint')} />
          <Button aria-expanded={copies} onClick={() => { setCopies((v) => !v) }}>{copies ? t('mail.hideCopies') : t('mail.copies')}</Button>
        </div>
        {copies ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label={t('mail.cc')} value={cc} onChange={(e) => { setCc(e.target.value) }} />
            <TextField label={t('mail.bcc')} value={bcc} onChange={(e) => { setBcc(e.target.value) }} />
          </div>
        ) : null}
        {templates.data && templates.data.length > 0 ? (
          <Select label={t('mail.template')} value="" placeholder={t('mail.pickTemplate')} options={templates.data.map((x) => ({ value: String(x.id), label: x.name }))} onChange={applyTemplate} />
        ) : null}
        <TextField label={t('mail.subject')} required maxLength={200} value={subject} onChange={(e) => { setSubject(e.target.value) }} />
        <MailEditor label={t('mail.bodyEditor')} value={html} onChange={(h) => { setHtml(h) }} />
        <div className="space-y-2">
          <input ref={picker} type="file" multiple hidden aria-label={t('mail.attach')} onChange={(e) => { void pickFiles(e.target.files) }} />
          <div className="flex flex-wrap items-center gap-2">
            <Button icon={Paperclip} disabled={busy} onClick={() => { picker.current?.click() }}>{uploading ? t('mail.uploading') : t('mail.attach')}</Button>
            <span className="text-xs text-muted">{t('mail.attachHint')}</span>
          </div>
          {fileError ? <Banner kind="error">{fileError}</Banner> : null}
          {attachments && attachments.length > 0 ? (
            <p className="text-sm text-muted">{t('mail.attachments')}: {attachments.map((a) => a.name).join(', ')}</p>
          ) : null}
          {files.length > 0 ? (
            <ul className="divide-y divide-line rounded-control border border-line text-sm">
              {files.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                  <span className="min-w-0 truncate">{f.filename} <span className="text-muted">({formatSize(f.size)})</span></span>
                  <IconButton icon={X} label={t('mail.attachRemove', { name: f.filename })} size="sm" onClick={() => { removeFile(f) }} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </form>
    </Dialog>
  )
}
