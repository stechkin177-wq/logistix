import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { Button } from '../../../shared/ui/Button'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../../shared/ui/DataTable'
import { Dialog } from '../../../shared/ui/Dialog'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { userLabel, useUsersQuery, type CompanyUser } from '../../../shared/users/useUsers'
import { useDepartments, type Department } from './useDepartments'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Network, Plus } from '../../../shared/ui/icons'
import { DeleteButton, EditButton } from '../../../shared/ui/IconButton'
import { LABEL_CLASS } from '../../../shared/ui/fieldStyles'

function DepartmentDialog({ department, onClose, onDelete }: { department: Department | null; onClose: () => void; onDelete?: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [name, setName] = useState(department?.name ?? '')
  const users = useUsersQuery()
  const [members, setMembers] = useState<number[]>(department?.members ?? [])
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const ref = useRef<HTMLFormElement>(null)
  useFocusInvalid(ref, errors)
  const permission = department ? 'users.update' : 'users.create'
  const save = useMutation({
    meta: { toast: 'toasts.settings.departmentSaved' },
    mutationFn: (body: { name: string; members: number[] }) =>
      department ? api.patch<Department>(`/departments/${String(department.id)}/`, body) : api.post<Department>('/departments/', body),
    onSuccess: async () => { await Promise.all([qc.invalidateQueries({ queryKey: ['departments'] }), qc.invalidateQueries({ queryKey: ['users'] })]); onClose() },
    onError: (error) => { setErrors(serverErrors(error, t, (p) => p === 'name')) },
  })
  const submit = () => {
    if (!name.trim()) {
      setErrors({ fields: { name: t('errors.requiredField') }, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    save.mutate({ name: name.trim(), members })
  }
  return (
    <Dialog
      open
      title={department ? t('departments.edit') : t('departments.new')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          {department && onDelete ? <DeleteButton permission="users.delete" label={t('common.delete')} onClick={onDelete} className="mr-auto" /> : null}
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission={permission} variant="primary" onClick={submit} disabled={save.isPending}>{t('common.save')}</WriteButton>
        </>
      }
    >
      <form ref={ref} noValidate className="space-y-2" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <FormBanner message={errors.banner} />
        <TextField label={t('departments.name')} required data-autofocus value={name} error={errors.fields.name} onChange={(e) => { setName(e.target.value) }} />
        <fieldset className="space-y-1">
          <legend className={LABEL_CLASS}>{t('departments.members')}</legend>
          <div className="flex max-h-60 flex-col gap-1 overflow-y-auto">
          {(users.data ?? []).map((u) => (
            <Checkbox
              key={u.id}
              variant="check"
              label={userLabel(u)}
              checked={members.includes(u.id)}
              onChange={(e) => { setMembers((cur) => (e.target.checked ? [...cur, u.id] : cur.filter((x) => x !== u.id))) }}
            />
          ))}
          </div>
        </fieldset>
      </form>
    </Dialog>
  )
}

/** Отделы: список, создание/переименование, удаление (права раздела users). */
export function DepartmentsPage() {
  const { t } = useTranslation()
  const list = useDepartments()
  const qc = useQueryClient()
  const users = useUsersQuery()
  const [editor, setEditor] = useState<{ department: Department | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<Department | null>(null)
  const remove = useMutation({
    meta: { toast: 'toasts.settings.departmentDeleted' },
    mutationFn: (id: number) => api.delete(`/departments/${String(id)}/`),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['departments'] }); await qc.invalidateQueries({ queryKey: ['users'] }); setToDelete(null) },
  })

  const membersOf = (d: Department): CompanyUser[] =>
    (d.members ?? []).map((id) => users.data?.find((u) => u.id === id)).filter((u): u is CompanyUser => u !== undefined)

  const columns: Column<Department>[] = [
    {
      key: 'name',
      header: t('departments.title'),
      cell: (d) => (
        <button type="button" className="text-left name-link" onClick={() => { setEditor({ department: d, nonce: Date.now() }) }}>
          {d.name}
        </button>
      ),
    },
    { key: 'count', header: t('departments.count'), cell: (d) => (d.members ?? []).length },
    {
      key: 'members',
      header: t('departments.composition'),
      mobileLabel: '',
      cell: (d) => {
        const people = membersOf(d)
        if (people.length === 0) return null
        return (
          <span className="flex flex-wrap gap-1">
            {people.map((u) => (
              <span key={u.id} className="rounded border border-line bg-surface-2 px-1.5 py-0.5 text-xs leading-4 text-ink">{userLabel(u)}</span>
            ))}
          </span>
        )
      },
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (d) => (
        <span className="flex justify-end gap-1.5">
          <EditButton permission="users.update" label={t('departments.editNamed', { name: d.name })} onClick={() => { setEditor({ department: d, nonce: Date.now() }) }} />
          <DeleteButton permission="users.delete" label={t('departments.deleteNamed', { name: d.name })} onClick={() => { setToDelete(d) }} />
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-3">
      <PageHeader icon={Network} title={t('nav.departments')} hint="departments"
        actions={
          <>
            <WriteButton permission="users.create" variant="primary" icon={Plus} onClick={() => { setEditor({ department: null, nonce: Date.now() }) }}>{t('departments.new')}</WriteButton>
          </>
        }
      />
      <DataTable
        onRowClick={(d) => { setEditor({ department: d, nonce: Date.now() }) }}
        caption={t('nav.departments')}
        columns={columns}
        rows={list.data}
        rowKey={(d) => d.id}
        loading={list.isFetching}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => void list.refetch()}
        empty={<EmptyState title={t('departments.empty')} hint={t('departments.emptyHint')} />}
      />
      {editor ? <DepartmentDialog key={editor.nonce} department={editor.department} onClose={() => { setEditor(null) }} onDelete={() => { setToDelete(editor.department); setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('departments.deleteTitle')}
        message={t('departments.deleteMessage', { name: toDelete?.name ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </div>
  )
}
