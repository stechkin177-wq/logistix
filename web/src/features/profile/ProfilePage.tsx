import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { SESSION_KEY } from '../../shared/auth/sessionQuery'
import { useSession } from '../../shared/auth/useSession'
import { browserLabel } from '../../shared/format/userAgent'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../shared/forms/serverErrors'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardBody, CardHeader } from '../../shared/ui/Card'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FormBanner } from '../../shared/ui/FormBanner'
import { KeyRound, UserRound } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { TextField } from '../../shared/ui/TextField'
import { pushToast } from '../../shared/ui/toast'
import { ChangePasswordDialog } from '../account/ChangePasswordDialog'

interface LoginRow {
  id: number
  action: 'login' | 'login_failed'
  created_at: string
  ip: string | null
  user_agent: string
  reason: string
  current_device: boolean
}

function NameForm() {
  const { t } = useTranslation()
  const { session } = useSession()
  const qc = useQueryClient()
  const [name, setName] = useState(session?.user.full_name ?? '')
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const save = useMutation({
    mutationFn: () => api.patch<unknown>('/profile/', { full_name: name.trim() }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: SESSION_KEY }); await qc.invalidateQueries({ queryKey: ['users'] }); pushToast('success', t('profile.saved')) },
    onError: (error) => { setErrors(serverErrors(error, t, (p) => p === 'full_name')) },
  })
  const profile = session?.profile
  return (
    <Card aria-label={t('profile.main')}>
      <CardHeader title={t('profile.main')} />
      <CardBody>
        <form noValidate className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setErrors(NO_ERRORS); save.mutate() }}>
          <FormBanner message={errors.banner} />
          <TextField label={t('profile.name')} value={name} error={errors.fields.full_name} onChange={(e) => { setName(e.target.value) }} />
          <TextField label={t('profile.email')} value={session?.user.email ?? session?.user.phone ?? ''} readOnly disabled hint={t('profile.loginHint')} />
          <TextField label={t('profile.role')} value={session?.role?.name ?? ''} readOnly disabled hint={t('profile.roleHint')} />
          {profile?.position_name ? <TextField label={t('profile.position')} value={profile.position_name} readOnly disabled /> : null}
          <div className="sm:col-span-2">
            <Button type="submit" variant="primary" disabled={save.isPending || name.trim() === (session?.user.full_name ?? '')}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
          </div>
        </form>
      </CardBody>
    </Card>
  )
}

function PasswordCard() {
  const { t } = useTranslation()
  const { session } = useSession()
  const first = session?.user.has_password === false
  const [open, setOpen] = useState(false)
  return (
    <Card aria-label={t('account.securityTitle')}>
      <CardHeader title={t('account.securityTitle')} hint={t('account.securityHint')} />
      <CardBody>
        <Button icon={KeyRound} onClick={() => { setOpen(true) }}>{t(first ? 'account.setPassword' : 'account.changePassword')}</Button>
        {open ? <ChangePasswordDialog first={first} onClose={() => { setOpen(false) }} /> : null}
      </CardBody>
    </Card>
  )
}

function MyLogins() {
  const { t } = useTranslation()
  const list = useQuery({ queryKey: ['profile', 'logins'], queryFn: ({ signal }) => api.get<LoginRow[]>('/profile/logins/', undefined, { signal }) })
  // повторяющиеся входы с одного адреса показываем одной строкой - последним входом (список приходит от новых к старым)
  const rows = (() => {
    const seen = new Set<string>()
    return (list.data ?? []).filter((e) => { const k = `${e.action}|${e.ip ?? ''}`; if (seen.has(k)) return false; seen.add(k); return true })
  })()
  const columns: Column<LoginRow>[] = [
    { key: 'when', header: t('audit.when'), cell: (e) => <DateTime value={e.created_at} /> },
    {
      key: 'result',
      header: t('audit.result'),
      cell: (e) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <Badge tone={e.action === 'login' ? 'success' : 'danger'}>{t(`audit.${e.action}`)}</Badge>
          {e.current_device ? <Badge tone="info">{t('profile.thisDevice')}</Badge> : null}
        </span>
      ),
    },
    { key: 'ip', header: t('audit.ip'), cell: (e) => <span className="tabular-nums">{e.ip}</span> },
    { key: 'browser', header: t('audit.device'), cell: (e) => browserLabel(e.user_agent) },
  ]
  return (
    <Card aria-label={t('profile.logins')}>
      <CardHeader title={t('profile.logins')} hint={t('profile.loginsHint')} />
      <DataTable
        bare
        caption={t('profile.logins')}
        columns={columns}
        rows={rows}
        rowKey={(e) => e.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={<EmptyState icon={KeyRound} title={t('profile.loginsEmpty')} />}
      />
    </Card>
  )
}

/** Профиль сотрудника: имя, учётные данные (чтение), смена пароля и журнал «Мои входы». */
export function ProfilePage() {
  const { t } = useTranslation()
  return (
    <div className="space-y-3">
      <PageHeader icon={UserRound} title={t('nav.profileTitle')} />
      <Banner kind="info">{t('profile.sessionNote')}</Banner>
      <NameForm />
      <PasswordCard />
      <MyLogins />
    </div>
  )
}
