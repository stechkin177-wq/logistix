import { NotSet } from '../../../shared/ui/NotSet'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { DateTime } from '../../../shared/ui/DateTime'
import { Button } from '../../../shared/ui/Button'
import { Dialog } from '../../../shared/ui/Dialog'
import { TextField } from '../../../shared/ui/TextField'
import { pushToast } from '../../../shared/ui/toast'
import { useSession } from '../../../shared/auth/useSession'
import { Badge } from '../../../shared/ui/Badge'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { userLabel, useUsersQuery, type CompanyUser } from '../../../shared/users/useUsers'
import { useDepartments } from '../departments/useDepartments'
import { MemberDrawer } from './MemberDrawer'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Users, Plus } from '../../../shared/ui/icons'

/** Запрос дополнительных пользователей: количество и комментарий владельцу платформы. */
function SeatRequestDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const [seats, setSeats] = useState('1')
  const [comment, setComment] = useState('')
  const send = useMutation({
    mutationFn: () => api.post<unknown>('/billing/seat-requests/', { seats: Number(seats), comment: comment.trim() }),
    onSuccess: () => { pushToast('success', t('users.seatRequestSent')); onClose() },
  })
  const valid = Number.isInteger(Number(seats)) && Number(seats) >= 1
  return (
    <Dialog
      open
      title={t('users.requestSeats')}
      onClose={onClose}
      busy={send.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={send.isPending}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => { send.mutate() }} disabled={send.isPending || !valid}>{t('users.seatRequestSend')}</Button>
        </>
      }
    >
      <div className="space-y-2">
        <p className="text-sm text-slate-600 dark:text-slate-300">{t('users.seatRequestHint')}</p>
        <TextField label={t('users.seatRequestCount')} type="number" min={1} data-autofocus value={seats} onChange={(e) => { setSeats(e.target.value) }} />
        <TextField label={t('users.seatRequestComment')} value={comment} onChange={(e) => { setComment(e.target.value) }} />
        {send.isError ? <p role="alert" className="text-xs text-red-600">{errorMessage(send.error, t)}</p> : null}
      </div>
    </Dialog>
  )
}

/** Сотрудники компании: создание/присоединение, роль, отдел, активность (удаления нет). */
export function UsersPage() {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const list = useUsersQuery()
  const { departments } = useDepartments()
  const qc = useQueryClient()
  const [seatsOpen, setSeatsOpen] = useState(false)
  const [toEnd, setToEnd] = useState<CompanyUser | null>(null)
  const endSession = useMutation({
    mutationFn: (id: number) => api.post<unknown>(`/users/${String(id)}/terminate-session/`, {}),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['users'] }); pushToast('success', t('users.sessionEnded')); setToEnd(null) },
  })
  const [editor, setEditor] = useState<{ member: CompanyUser | null; nonce: number } | null>(null)

  const columns: Column<CompanyUser>[] = [
    {
      key: 'name',
      header: t('users.fullName'),
      cell: (u) =>
        hasPermission('users.update') ? (
          <button type="button" className="text-left name-link" onClick={() => { setEditor({ member: u, nonce: Date.now() }) }}>
            {userLabel(u)}
          </button>
        ) : (
          <span className="font-medium">{userLabel(u)}</span>
        ),
    },
    { key: 'login', header: t('users.login'), cell: (u) => u.email ?? u.phone },
    { key: 'position', header: t('users.position'), cell: (u) => u.position_name ?? <NotSet /> },
    { key: 'role', header: t('users.role'), cell: (u) => u.role_name ?? <NotSet /> },
    {
      key: 'department',
      header: t('users.departments'),
      cell: (u) => {
        const ids = u.departments?.length ? u.departments : u.department != null ? [u.department] : []
        return ids.map((id) => departments.find((d) => d.id === id)?.name).filter(Boolean).join(', ')
      },
    },
    { key: 'last_login', header: t('users.lastLogin'), cell: (u) => (u.last_login ? <DateTime value={u.last_login} /> : t('users.neverLoggedIn')) },
    {
      key: 'active',
      header: t('common.status'),
      cell: (u) => (
        <span className="inline-flex items-center gap-2">
          <Badge tone={u.is_active ? 'success' : 'neutral'}>{t(u.is_active ? 'common.active' : 'common.inactive')}</Badge>
          {u.invite_pending ? <Badge tone="warning">{t('users.invitePending')}</Badge> : null}
          {u.is_me ? <span className="text-xs text-slate-500">{t('users.itsYou')}</span> : null}
        </span>
      ),
    },
    ...(hasPermission('users.update')
      ? [{
          key: 'end',
          header: '',
          cell: (u: CompanyUser) =>
            u.is_me ? null : (
              <button type="button" className="text-xs text-red-700 hover:underline dark:text-red-300" onClick={(e) => { e.stopPropagation(); setToEnd(u) }}>
                {t('users.endSession')}
              </button>
            ),
        }]
      : []),
  ]

  return (
    <div className="space-y-3">
      <PageHeader icon={Users} title={t('nav.users')} hint="users"
        actions={
          <>
            {hasPermission('audit.view') ? <Link to="/settings/audit" className="text-sm text-brand-700 hover:underline dark:text-brand-300">{t('users.loginAudit')}</Link> : null}
            <WriteButton permission="users.create" onClick={() => { setSeatsOpen(true) }}>{t('users.requestSeats')}</WriteButton>
            <WriteButton permission="users.create" variant="primary" icon={Plus} onClick={() => { setEditor({ member: null, nonce: Date.now() }) }}>{t('users.new')}</WriteButton>
          </>
        }
      />
      <DataTable
        onRowClick={(u) => { setEditor({ member: u, nonce: Date.now() }) }}
        caption={t('nav.users')}
        columns={columns}
        rows={list.data}
        rowKey={(u) => u.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={<EmptyState title={t('users.empty')} />}
      />
      {seatsOpen ? <SeatRequestDialog onClose={() => { setSeatsOpen(false) }} /> : null}
      <ConfirmDialog
        open={toEnd !== null}
        danger
        title={t('users.endSessionTitle')}
        message={t('users.endSessionMessage', { name: toEnd ? userLabel(toEnd) : '' })}
        confirmLabel={t('users.endSession')}
        busy={endSession.isPending}
        error={endSession.isError ? errorMessage(endSession.error, t) : undefined}
        onConfirm={() => { if (toEnd) endSession.mutate(toEnd.id) }}
        onCancel={() => { setToEnd(null); endSession.reset() }}
      />
      {editor ? <MemberDrawer key={editor.nonce} member={editor.member} onClose={() => { setEditor(null) }} /> : null}
    </div>
  )
}
