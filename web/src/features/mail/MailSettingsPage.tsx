import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardHeader } from '../../shared/ui/Card'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Dialog } from '../../shared/ui/Dialog'
import { Mail, Plus } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Badge } from '../../shared/ui/Badge'
import { Toggle } from '../../shared/ui/Toggle'
import { pushToast } from '../../shared/ui/toast'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useCreateMailAccount, useCreateMailTemplate, useDeleteMailAccount, useDeleteMailTemplate, useMailAccounts, useMailTemplates, useTestMailAccount, useUpdateMailAccount, useUpdateMailTemplate } from './hooks'
import type { MailAccount, MailAccountForm, MailSecurity, MailTemplate } from './types'
import { DeleteButton, EditButton } from '../../shared/ui/IconButton'
import { useUsers, userLabel } from '../../shared/users/useUsers'

const SECURITY: MailSecurity[] = ['starttls', 'ssl', 'none']
const DEFAULT_PORT: Record<MailSecurity, number> = { starttls: 587, ssl: 465, none: 25 }

function AccountDialog({ account, first, accounts, onClose }: { account: MailAccount | null; first: boolean; accounts: MailAccount[]; onClose: () => void }) {
  const { t } = useTranslation()
  const create = useCreateMailAccount()
  const update = useUpdateMailAccount()
  const users = useUsers()
  const [form, setForm] = useState<MailAccountForm>({
    name: account?.name ?? '', send_only: account?.send_only ?? true, is_default: account?.is_default ?? first, signature: account?.signature ?? '',
    host: account?.host ?? '', port: account?.port ?? 587, security: account?.security ?? 'starttls', username: account?.username ?? '',
    password: '', from_email: account?.from_email ?? '', from_name: account?.from_name ?? '', is_active: account?.is_active ?? true, owner: account?.owner ?? null,
  })
  const set = <K extends keyof MailAccountForm>(key: K, value: MailAccountForm[K]) => { setForm((f) => ({ ...f, [key]: value })) }
  const busy = create.isPending || update.isPending
  const error = account ? update.error : create.error
  // один сотрудник - один ящик: занятого другим ящиком сотрудника выбрать нельзя
  const taken = form.owner !== null ? accounts.find((a) => a.owner === form.owner && a.id !== account?.id) : undefined
  const ready = form.host.trim() !== '' && form.from_email.trim() !== '' && !taken
  const submit = () => {
    if (!ready) return
    if (account) update.mutate({ id: account.id, body: form }, { onSuccess: onClose })
    else create.mutate(form, { onSuccess: onClose })
  }
  return (
    <Dialog
      open
      title={account ? t('mail.accountEdit') : t('mail.accountNew')}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={busy || !ready}>{busy ? t('common.saving') : t('common.save')}</Button>
        </>
      }
    >
      <form className="grid gap-3 sm:grid-cols-2" noValidate onSubmit={(e) => { e.preventDefault(); submit() }}>
        {error ? <div className="sm:col-span-2"><Banner kind="error">{errorMessage(error, t)}</Banner></div> : null}
        <TextField label={t('mail.name')} value={form.name} onChange={(e) => { set('name', e.target.value) }} placeholder={t('mail.namePlaceholder')} hint={t('mail.nameHint')} />
        <TextField label={t('mail.fromName')} value={form.from_name} onChange={(e) => { set('from_name', e.target.value) }} hint={t('mail.fromNameHint')} />
        <TextField label={t('mail.fromEmail')} type="email" required value={form.from_email} onChange={(e) => { set('from_email', e.target.value) }} />
        <TextField label={t('mail.username')} value={form.username} autoComplete="off" onChange={(e) => { set('username', e.target.value) }} />
        <TextField label={t('mail.host')} required value={form.host} onChange={(e) => { set('host', e.target.value) }} placeholder="smtp.company.kz" />
        <Select label={t('mail.security')} value={form.security} options={SECURITY.map((s) => ({ value: s, label: t(`mail.securityKinds.${s}`) }))} onChange={(v) => { const s = SECURITY.find((x) => x === v) ?? 'starttls'; setForm((f) => ({ ...f, security: s, port: DEFAULT_PORT[s] })) }} />
        <TextField label={t('mail.port')} type="number" value={form.port} onChange={(e) => { set('port', Number(e.target.value)) }} hint={t('mail.portHint')} />
        <TextField
          label={t('mail.password')}
          type="password"
          autoComplete="new-password"
          value={form.password}
          onChange={(e) => { set('password', e.target.value) }}
          hint={account?.has_password ? t('mail.passwordKept') : t('mail.passwordHint')}
        />
        {users.allowed ? (
          <div className="sm:col-span-2">
            <Select
              label={t('mail.owner')}
              hint={t('mail.ownerHint')}
              error={taken ? t('mail.ownerTaken') : undefined}
              value={form.owner === null ? '' : String(form.owner)}
              options={[{ value: '', label: t('mail.ownerNone') }, ...users.users.filter((u) => u.is_active || u.user_id === form.owner).map((u) => ({ value: String(u.user_id), label: userLabel(u) }))]}
              onChange={(v) => { set('owner', v === '' ? null : Number(v)) }}
            />
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <TextArea label={t('mail.signature')} rows={4} maxLength={2000} value={form.signature} onChange={(e) => { set('signature', e.target.value) }} hint={t('mail.signatureHint')} />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Toggle label={t('mail.makeDefault')} checked={form.is_default} onChange={(e) => { set('is_default', e.target.checked) }} />
          <Toggle label={t('mail.active')} checked={form.is_active} onChange={(e) => { set('is_active', e.target.checked) }} />
          <Toggle label={t('mail.sendOnly')} checked={form.send_only} onChange={(e) => { set('send_only', e.target.checked) }} />
        </div>
      </form>
    </Dialog>
  )
}

function Accounts({ accounts }: { accounts: MailAccount[] }) {
  const { t } = useTranslation()
  const test = useTestMailAccount()
  const remove = useDeleteMailAccount()
  const [editor, setEditor] = useState<{ account: MailAccount | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<MailAccount | null>(null)
  const [testingId, setTestingId] = useState<number | null>(null)
  const runTest = (a: MailAccount) => {
    setTestingId(a.id)
    test.mutate(a.id, {
      onSuccess: (r) => { pushToast(r.state === 'sent' ? 'success' : 'error', r.state === 'sent' ? t('mail.testSent', { to: r.to }) : t('mail.testFailed', { error: r.error })) },
      onError: (e) => { pushToast('error', errorMessage(e, t)) },
      onSettled: () => { setTestingId(null) },
    })
  }
  return (
    <Card>
      <CardHeader title={t('mail.accountsTitle')} actions={<WriteButton icon={Plus} permission="mail.manage_account" onClick={() => { setEditor({ account: null, nonce: Date.now() }) }}>{t('mail.accountNew')}</WriteButton>} />
      {accounts.length === 0 ? <p className="p-4 text-sm text-muted">{t('mail.accountsEmpty')}</p> : (
        <ul className="divide-y divide-line text-sm">
          {accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="font-medium">{a.name || a.from_email}</span>
                {a.is_default ? <span className="ml-2"><Badge tone="success">{t('mail.defaultBadge')}</Badge></span> : null}
                {!a.is_active ? <span className="ml-2"><Badge tone="neutral">{t('mail.inactiveBadge')}</Badge></span> : null}
                {a.owner !== null ? <span className="ml-2"><Badge tone="info">{a.owner_name}</Badge></span> : null}
                <span className="block text-xs text-muted">{a.from_name ? `${a.from_name} <${a.from_email}>` : a.from_email} · {a.host}:{a.port}</span>
              </span>
              <span className="flex items-center gap-1">
                <WriteButton permission="mail.manage_account" disabled={testingId !== null} onClick={() => { runTest(a) }} aria-label={t('mail.testNamed', { name: a.name || a.from_email })}>
                  {testingId === a.id ? t('mail.sending') : t('mail.check')}
                </WriteButton>
                <EditButton permission="mail.manage_account" label={t('mail.accountEditNamed', { name: a.name || a.from_email })} onClick={() => { setEditor({ account: a, nonce: Date.now() }) }} />
                <DeleteButton permission="mail.manage_account" label={t('mail.accountDeleteNamed', { name: a.name || a.from_email })} onClick={() => { setToDelete(a) }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {editor ? <AccountDialog key={editor.nonce} account={editor.account} first={accounts.length === 0} accounts={accounts} onClose={() => { setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('mail.accountDeleteTitle')}
        message={t('mail.accountDeleteMessage', { name: toDelete?.name || toDelete?.from_email || '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </Card>
  )
}

function TemplateDialog({ template, onClose }: { template: MailTemplate | null; onClose: () => void }) {
  const { t } = useTranslation()
  const create = useCreateMailTemplate()
  const update = useUpdateMailTemplate()
  const [name, setName] = useState(template?.name ?? '')
  const [subject, setSubject] = useState(template?.subject ?? '')
  const [body, setBody] = useState(template?.body ?? '')
  const busy = create.isPending || update.isPending
  const error = template ? update.error : create.error
  const submit = () => {
    if (!name.trim()) return
    const payload = { name: name.trim(), subject, body }
    if (template) update.mutate({ id: template.id, body: payload }, { onSuccess: onClose })
    else create.mutate(payload, { onSuccess: onClose })
  }
  return (
    <Dialog
      open
      title={template ? t('mail.templateEdit') : t('mail.templateNew')}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={busy || !name.trim()}>{busy ? t('common.saving') : t('common.save')}</Button>
        </>
      }
    >
      <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); submit() }}>
        {error ? <Banner kind="error">{errorMessage(error, t)}</Banner> : null}
        <TextField label={t('mail.templateName')} required value={name} maxLength={120} onChange={(e) => { setName(e.target.value) }} />
        <TextField label={t('mail.subject')} value={subject} maxLength={200} onChange={(e) => { setSubject(e.target.value) }} />
        <TextArea label={t('mail.body')} rows={8} value={body} onChange={(e) => { setBody(e.target.value) }} hint={t('mail.placeholdersHint')} />
      </form>
    </Dialog>
  )
}

function Templates() {
  const { t } = useTranslation()
  const list = useMailTemplates()
  const remove = useDeleteMailTemplate()
  const [editor, setEditor] = useState<{ template: MailTemplate | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<MailTemplate | null>(null)
  return (
    <Card>
      <CardHeader title={t('mail.templatesTitle')} actions={<WriteButton icon={Plus} permission="mail.manage_account" onClick={() => { setEditor({ template: null, nonce: Date.now() }) }}>{t('mail.templateNew')}</WriteButton>} />
      {list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
      {list.isError ? <div className="p-4"><Banner kind="error">{errorMessage(list.error, t)}</Banner></div> : null}
      {list.data && list.data.length === 0 ? <p className="p-4 text-sm text-muted">{t('mail.templatesEmpty')}</p> : null}
      {list.data && list.data.length > 0 ? (
        <ul className="divide-y divide-line text-sm">
          {list.data.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span><span className="font-medium">{x.name}</span><span className="block text-xs text-muted">{x.subject}</span></span>
              <span className="flex items-center gap-1">
                <EditButton permission="mail.manage_account" label={t('mail.templateEditNamed', { name: x.name })} onClick={() => { setEditor({ template: x, nonce: Date.now() }) }} />
                <DeleteButton permission="mail.manage_account" label={t('mail.templateDeleteNamed', { name: x.name })} onClick={() => { setToDelete(x) }} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {editor ? <TemplateDialog key={editor.nonce} template={editor.template} onClose={() => { setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('mail.templateDeleteTitle')}
        message={t('mail.templateDeleteMessage', { name: toDelete?.name ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </Card>
  )
}

/** Настройки почты: SMTP-ящик компании (пароль только на запись) и шаблоны писем. */
export function MailSettingsPage() {
  const { t } = useTranslation()
  const accounts = useMailAccounts()
  return (
    <div className="space-y-4">
      <PageHeader icon={Mail} title={t('nav.mailSettings')} subtitle={t('mail.settingsIntro')} />
      {accounts.isPending ? <Spinner label={t('common.loading')} /> : null}
      {accounts.isError ? <Banner kind="error">{errorMessage(accounts.error, t)}</Banner> : null}
      {accounts.data ? <Accounts accounts={accounts.data} /> : null}
      <Templates />
    </div>
  )
}
