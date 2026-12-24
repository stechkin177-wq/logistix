import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { ApiError } from '../../../shared/api/errors'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { Dialog } from '../../../shared/ui/Dialog'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { Select } from '../../../shared/ui/Select'
import { usePhoneMask } from '../../../shared/ui/phoneMask'
import { TextField } from '../../../shared/ui/TextField'
import { pushToast } from '../../../shared/ui/toast'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { userLabel, type CompanyUser } from '../../../shared/users/useUsers'
import { useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { useLegalEntities } from '../../orders/hooks'
import { useDepartments } from '../departments/useDepartments'
import { useRoles } from '../roles/RolesPage'
import { LABEL_CLASS } from '../../../shared/ui/fieldStyles'
import { Copy } from '../../../shared/ui/icons'
import { Toggle } from '../../../shared/ui/Toggle'


interface CreateResult {
  id: number
  /** Есть только у присоединённого существующего пользователя (профиль чужого аккаунта не раскрывается). */
  login?: string
  full_name?: string
  /** Части одноразовой ссылки установки пароля (приглашение). */
  invite?: InviteParts
}

interface InviteParts { uid: string; token: string; expires_in_hours: number }

const inviteUrl = (i: InviteParts): string => `${window.location.origin}/setup-password?uid=${encodeURIComponent(i.uid)}&token=${encodeURIComponent(i.token)}`

/** Ссылка для сотрудника: копируется и передаётся любым способом; пароль выбирает сам сотрудник. */
function InvitePanel({ invite, onClose }: { invite: InviteParts; onClose: () => void }) {
  const { t } = useTranslation()
  const url = inviteUrl(invite)
  return (
    <Dialog fullOnMobile width="max-w-xl" open title={t('users.inviteTitle')} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('users.inviteDone')}</Button>}>
      <div className="space-y-3">
        <Banner kind="info">{t('users.inviteHint', { hours: invite.expires_in_hours })}</Banner>
        <TextField label={t('users.inviteLink')} readOnly value={url} onFocus={(e) => { e.currentTarget.select() }} />
        <Button
          icon={Copy}
          onClick={() => { void navigator.clipboard.writeText(url).then(() => { pushToast('success', t('users.inviteCopied')) }, () => { pushToast('error', t('users.inviteCopyFailed')) }) }}
        >
          {t('users.inviteCopy')}
        </Button>
      </div>
    </Dialog>
  )
}

/** Новый сотрудник или присоединение существующего пользователя (по логину решает сервер); правка роли/отдела/активности. */
export function MemberDrawer({ member, onClose }: { member: CompanyUser | null; onClose: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const editing = member !== null
  const canSave = useCanWrite(editing ? 'users.update' : 'users.create')
  const roles = useRoles()
  const { departments } = useDepartments()
  const [login, setLogin] = useState('')
  const loginMask = usePhoneMask(login, setLogin)
  const [fullName, setFullName] = useState('')
  const [password, setPassword] = useState('')
  // новый сотрудник по умолчанию получает ссылку и сам выбирает пароль; без приглашения пароль задаёт администратор
  const [invite, setInvite] = useState(true)
  const [invited, setInvited] = useState<InviteParts | null>(null)
  const [role, setRole] = useState(member?.role != null ? String(member.role) : '')
  const [active, setActive] = useState(member?.is_active ?? true)
  const positions = useHandbookValues('employee_position', { activeOnly: true })
  const legalEntities = useLegalEntities()
  const [position, setPosition] = useState(member?.position != null ? String(member.position) : '')
  const [phone, setPhone] = useState(member?.contact_phone ?? '')
  const [scope, setScope] = useState<'all' | 'departments'>(member?.orders_scope ?? 'all')
  const [deptIds, setDeptIds] = useState<number[]>(member?.departments ?? (member?.department != null ? [member.department] : []))
  const [entity, setEntity] = useState(member?.default_legal_entity != null ? String(member.default_legal_entity) : '')
  const [newName, setNewName] = useState(member?.full_name ?? '')
  const [newPassword, setNewPassword] = useState('')
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const formRef = useRef<HTMLFormElement>(null)
  useFocusInvalid(formRef, errors)

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      member ? api.patch<unknown>(`/users/${String(member.id)}/`, body) : api.post<CreateResult>('/users/', body),
    onSuccess: async (result) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['users'] }), qc.invalidateQueries({ queryKey: ['roles'] })])
      if (!editing) {
        const created = result as CreateResult
        if (created.invite) { setInvited(created.invite); pushToast('success', t('users.created')); return }
        pushToast('success', created.login !== undefined && created.full_name === undefined ? t('users.attached', { login: created.login }) : t('users.created'))
      }
      onClose()
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'limit_exceeded') {
        setErrors({ fields: {}, banner: t('users.limitExceeded') })
        return
      }
      setErrors(serverErrors(error, t, (p) => ['login', 'password', 'new_password', 'full_name', 'role', 'department', 'departments', 'position', 'contact_phone', 'orders_scope', 'default_legal_entity', 'is_active'].includes(p)))
    },
  })

  const reissue = useMutation({
    meta: { toast: 'toasts.settings.inviteReissued' },
    mutationFn: () => api.post<InviteParts>(`/users/${String(member?.id ?? 0)}/invite/`),
    onSuccess: (parts) => { setInvited(parts) },
    onError: (error) => { setErrors(serverErrors(error, t, () => false)) },
  })

  const submit = () => {
    const local: Record<string, string> = {}
    if (!editing && !login.trim()) local.login = t('errors.requiredField')
    if (!editing && !invite && !password) local.password = t('errors.requiredField')
    if (!role) local.role = t('errors.requiredField')
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    if (member) {
      // только изменившиеся поля: лишний role для самого себя сервер отвергает
      const body: Record<string, unknown> = {}
      if (role !== String(member.role ?? '')) body.role = Number(role)
      if (active !== member.is_active) body.is_active = active
      if (position !== String(member.position ?? '')) body.position = position ? Number(position) : null
      if (phone !== member.contact_phone) body.contact_phone = phone.trim()
      if (scope !== member.orders_scope) body.orders_scope = scope
      const before = [...(member.departments ?? [])].sort((a, b) => a - b).join(',')
      if ([...deptIds].sort((a, b) => a - b).join(',') !== before) body.departments = deptIds
      if (entity !== String(member.default_legal_entity ?? '')) body.default_legal_entity = entity ? Number(entity) : null
      if (newName.trim() !== member.full_name) body.full_name = newName.trim()
      if (newPassword) body.new_password = newPassword
      save.mutate(body)
    } else {
      save.mutate({
        login: login.trim(),
        full_name: fullName.trim(),
        role: Number(role),
        ...(invite ? { invite: true } : { password }),
        position: position ? Number(position) : null,
        contact_phone: phone.trim(),
        orders_scope: scope,
        departments: deptIds,
        default_legal_entity: entity ? Number(entity) : null,
      })
    }
  }

  const f = errors.fields
  if (invited) return <InvitePanel invite={invited} onClose={onClose} />
  return (
    <Dialog fullOnMobile width="max-w-xl"
      open
      title={member ? t('users.editNamed', { name: userLabel(member) }) : t('users.new')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission={editing ? 'users.update' : 'users.create'} variant="primary" onClick={submit} disabled={save.isPending}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form ref={formRef} noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (canSave) submit() }}>
        <FormBanner message={errors.banner} />
        {editing ? null : (
          <>
            <Banner kind="info">{t('users.attachHint')}</Banner>
            <TextField {...loginMask} label={t('users.loginPhone')} required error={f.login} hint={t('users.loginHint')} autoComplete="off" />
            <TextField label={t('users.fullName')} value={fullName} error={f.full_name} onChange={(e) => { setFullName(e.target.value) }} />
            <Toggle label={t('users.inviteToggle')} checked={invite} onChange={(e) => { setInvite(e.target.checked) }} />
            {invite ? <p className="text-xs text-muted">{t('users.inviteToggleHint')}</p> : (
              <TextField label={t('users.password')} type="password" required value={password} error={f.password} hint={t('users.passwordHint')} autoComplete="new-password" onChange={(e) => { setPassword(e.target.value) }} />
            )}
          </>
        )}
        <Select
          label={t('users.role')}
          required
          value={role}
          placeholder={t('common.none')}
          error={f.role}
          disabled={roles.isError}
          options={(roles.data ?? []).map((r) => ({ value: String(r.id), label: r.name }))}
          onChange={setRole}
        />
        {roles.isError ? <p className="text-xs text-amber-700">{t('users.rolesUnavailable')}</p> : null}
        <Select
          label={t('users.position')}
          value={position}
          placeholder={t('common.none')}
          error={f.position}
          options={positions.values.map((v) => ({ value: String(v.id), label: v.name }))}
          onChange={setPosition}
        />
        <TextField label={t('users.contactPhone')} type="tel" value={phone} error={f.contact_phone} onChange={(e) => { setPhone(e.target.value) }} />
        {editing && !member.is_me ? (
          <>
            <TextField label={t('users.fullName')} value={newName} error={f.full_name} onChange={(e) => { setNewName(e.target.value) }} />
            <WriteButton permission="users.update" icon={Copy} onClick={() => { reissue.mutate() }} disabled={reissue.isPending}>{member.invite_pending ? t('users.inviteLinkAgain') : t('users.inviteReset')}</WriteButton>
            <TextField label={t('users.newPassword')} type="password" value={newPassword} error={f.new_password} hint={t('users.newPasswordHint')} autoComplete="new-password" onChange={(e) => { setNewPassword(e.target.value) }} />
          </>
        ) : null}
        <Select
          label={t('users.ordersScope')}
          value={scope}
          error={f.orders_scope}
          options={[{ value: 'all', label: t('users.scopeAll') }, { value: 'departments', label: t('users.scopeDepartments') }]}
          onChange={(v) => { setScope(v as 'all' | 'departments') }}
        />
        {scope === 'departments' ? <p className="text-xs text-slate-500">{t('users.scopeDepartmentsHint')}</p> : null}
        <fieldset className="space-y-1">
          <legend className={LABEL_CLASS}>{t('users.departments')}</legend>
          {departments.length === 0 ? <p className="text-xs text-slate-500">{t('departments.empty')}</p> : null}
          <div className="flex flex-col gap-1">
          {departments.map((d) => (
            <Checkbox
              key={d.id}
              variant="check"
              label={d.name}
              checked={deptIds.includes(d.id)}
              onChange={(e) => { setDeptIds((cur) => (e.target.checked ? [...cur, d.id] : cur.filter((x) => x !== d.id))) }}
            />
          ))}
          </div>
          {f.departments ? <p role="alert" className="text-xs text-red-600">{f.departments}</p> : null}
        </fieldset>
        <Select
          label={t('users.defaultLegalEntity')}
          value={entity}
          placeholder={t('common.none')}
          error={f.default_legal_entity}
          options={(legalEntities.data ?? []).map((e) => ({ value: String(e.id), label: e.name }))}
          onChange={setEntity}
        />
        {editing ? <Checkbox label={t('users.activeLabel')} checked={active} onChange={(e) => { setActive(e.target.checked) }} /> : null}
        {f.is_active ? <p role="alert" className="text-xs text-red-600">{f.is_active}</p> : null}
      </form>
    </Dialog>
  )
}
