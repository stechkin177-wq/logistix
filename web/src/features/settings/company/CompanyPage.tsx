import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { Toggle } from '../../../shared/ui/Toggle'
import { DateInput } from '../../../shared/ui/DateInput'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { Spinner } from '../../../shared/ui/Spinner'
import { TextField } from '../../../shared/ui/TextField'
import { pushToast } from '../../../shared/ui/toast'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { useSession } from '../../../shared/auth/useSession'
import { UsageBlock } from '../../billing/UsageBlock'
import { SubscriptionBlock } from './SubscriptionBlock'
import { timeZones } from './timezones'
import { PageHeader } from '../../../shared/ui/PageHeader'
import { Building, KeyRound } from '../../../shared/ui/icons'
import { Card, CardBody, CardHeader } from '../../../shared/ui/Card'
import { ActivityPicker } from '../../company/ActivityPicker'
import { COMPANY_ACTIVITIES, activityError, type Activity } from '../../company/activity'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { ChangePasswordDialog } from '../../account/ChangePasswordDialog'

interface CompanySettings {
  name: string
  /** Чем занимается компания; меняется отдельно, вместе с модулями. */
  activity?: Activity
  timezone: string
  language: 'ru' | 'kk'
  accounting_start: string | null
  /** Водитель обязан вводить пробег при завершении рейса. */
  require_odometer: boolean
  /** «Что делать без меня»: черновик счёта клиенту после завершения рейса. */
  auto_invoice_after_trip?: boolean
  /** «Что делать без меня»: напоминать о сроках ТО, документов и страховок. */
  auto_deadline_reminders?: boolean
  /** Срок хранения событий входа, дней (30-1095). */
  login_audit_retention_days: number
}

function CompanyForm({ settings }: { settings: CompanySettings }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const canSave = useCanWrite('company.update')
  const zones = useMemo(() => timeZones(), [])
  const [form, setForm] = useState({
    name: settings.name,
    timezone: settings.timezone,
    language: settings.language,
    accounting_start: settings.accounting_start ?? '',
    require_odometer: settings.require_odometer,
    retention: String(settings.login_audit_retention_days),
  })
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const ref = useRef<HTMLFormElement>(null)
  useFocusInvalid(ref, errors)
  const save = useMutation({
    mutationFn: (body: CompanySettings) => api.patch<CompanySettings>('/company/settings/', body),
    onSuccess: async () => {
      // пояс и язык компании приходят из сессии
      await Promise.all([qc.invalidateQueries({ queryKey: ['session'] }), qc.invalidateQueries({ queryKey: ['company'] })])
      pushToast('success', t('company.saved'))
    },
    onError: (error) => { setErrors(serverErrors(error, t, (p) => ['name', 'timezone', 'language', 'accounting_start', 'require_odometer', 'login_audit_retention_days'].includes(p))) },
  })
  const submit = () => {
    if (!form.name.trim()) {
      setErrors({ fields: { name: t('errors.requiredField') }, banner: undefined })
      return
    }
    const days = Number(form.retention)
    if (!Number.isInteger(days) || days < 30 || days > 1095) {
      setErrors({ fields: { login_audit_retention_days: t('company.retentionRange') }, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    save.mutate({ name: form.name.trim(), timezone: form.timezone.trim(), language: form.language, accounting_start: form.accounting_start || null, require_odometer: form.require_odometer, login_audit_retention_days: days })
  }
  const f = errors.fields
  return (
    <form ref={ref} noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (canSave) submit() }}>
      <FormBanner message={errors.banner} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <TextField label={t('company.name')} required value={form.name} disabled={!canSave} error={f.name} onChange={(e) => { setForm((s) => ({ ...s, name: e.target.value })) }} />
        <div>
          <TextField label={t('company.timezone')} list="tz-list" value={form.timezone} disabled={!canSave} error={f.timezone} hint={t('company.timezoneHint')} onChange={(e) => { setForm((s) => ({ ...s, timezone: e.target.value })) }} />
          <datalist id="tz-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
        </div>
        <TextField label={t('company.loginAuditRetention')} type="number" min={30} max={1095} inputMode="numeric" value={form.retention} disabled={!canSave} error={f.login_audit_retention_days} hint={t('company.loginAuditRetentionHint')} onChange={(e) => { setForm((s) => ({ ...s, retention: e.target.value })) }} />
        <DateInput label={t('company.accountingStart')} value={form.accounting_start} disabled={!canSave} error={f.accounting_start} hint={t('company.accountingStartHint')} onChange={(v) => { setForm((s) => ({ ...s, accounting_start: v })) }} />
        <div className="sm:col-span-2">
          <Checkbox label={t('company.requireOdometer')} checked={form.require_odometer} disabled={!canSave} onChange={(e) => { setForm((s) => ({ ...s, require_odometer: e.target.checked })) }} />
          <p className="mt-1 text-xs text-muted">{t('company.requireOdometerHint')}</p>
        </div>
      </div>
      <div className="flex justify-end">
        <WriteButton permission="company.update" variant="primary" type="submit" disabled={save.isPending}>{save.isPending ? t('common.saving') : t('common.save')}</WriteButton>
      </div>
    </form>
  )
}

/** Тип компании: перевозчик, экспедитор или смешанная. Включает нужные разделы и скрывает чужие. */
function ActivityBlock({ current }: { current: Activity }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const canSave = useCanWrite('company.manage_modules')
  const [target, setTarget] = useState<Activity | null>(null)
  const save = useMutation({
    mutationFn: (activity: Activity) => api.post('/company/activity/', { activity }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['session'] }), qc.invalidateQueries({ queryKey: ['company'] })])
      setTarget(null)
      pushToast('success', t('company.saved'))
    },
  })
  return (
    <Card aria-label={t('activity.title')}>
      <CardHeader title={t('activity.title')} />
      <CardBody>
        <ActivityPicker hideLegend options={current === 'solo' ? ['solo'] : COMPANY_ACTIVITIES} value={current} disabled={!canSave || current === 'solo' || save.isPending} onChange={(v) => { save.reset(); setTarget(v) }} />
        <ConfirmDialog
          open={target !== null}
          title={t('activity.changeTitle', { name: target ? t(`activity.${target}.name`) : '' })}
          message={t('activity.changeText')}
          confirmLabel={t('activity.change')}
          busy={save.isPending}
          error={save.isError ? activityError(save.error, t) : undefined}
          onConfirm={() => { if (target) save.mutate(target) }}
          onCancel={() => { setTarget(null) }}
        />
      </CardBody>
    </Card>
  )
}

type AutoRule = 'auto_invoice_after_trip' | 'auto_deadline_reminders'
const AUTO_RULES: { key: AutoRule; label: string; hint: string }[] = [
  { key: 'auto_invoice_after_trip', label: 'company.autoInvoice', hint: 'company.autoInvoiceHint' },
  { key: 'auto_deadline_reminders', label: 'company.autoDeadlines', hint: 'company.autoDeadlinesHint' },
]

/** «Что делать без меня»: система готовит черновики и напоминает; отправляет человек сам. */
function AutomationBlock({ settings }: { settings: CompanySettings }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const canSave = useCanWrite('company.update')
  const save = useMutation({
    mutationFn: (body: Partial<Record<AutoRule, boolean>>) => api.patch<CompanySettings>('/company/settings/', body),
    onSuccess: (data) => {
      qc.setQueryData(['company', 'settings'], data)
      pushToast('success', t('company.saved'))
    },
    onError: (error) => { pushToast('error', errorMessage(error, t)) },
  })
  return (
    <Card aria-label={t('company.autoTitle')}>
      <CardHeader title={t('company.autoTitle')} hint={t('company.autoHint')} />
      <CardBody>
        <ul className="divide-y divide-line">
          {AUTO_RULES.map((rule) => (
            <li key={rule.key} className="py-2 first:pt-0 last:pb-0">
              <Toggle
                label={t(rule.label)}
                checked={settings[rule.key] ?? true}
                disabled={!canSave || save.isPending}
                onChange={(e) => { save.mutate({ [rule.key]: e.target.checked }) }}
              />
              <p className="ml-11 text-xs text-muted">{t(rule.hint)}</p>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  )
}

/** Безопасность: смена собственного пароля (раньше была в меню профиля). */
function SecurityBlock() {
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

/** Компания: общие настройки, оформление и лицензия. */
export function CompanyPage() {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const canSeeLicense = hasPermission('company.manage_modules')
  const query = useQuery({ queryKey: ['company', 'settings'], queryFn: ({ signal }) => api.get<CompanySettings>('/company/settings/', undefined, { signal }) })
  return (
    <div className="space-y-3">
      <PageHeader icon={Building} title={t('nav.company')} hint="company" />
      <section aria-labelledby="company-main" className="space-y-2 rounded-card border border-line bg-surface p-4 shadow-card">
        <h2 id="company-main" className="text-sm font-semibold">{t('company.main')}</h2>
        {query.isError ? (
          <>
            <Banner kind="error">{errorMessage(query.error, t)}</Banner>
            <Button onClick={() => void query.refetch()}>{t('table.retry')}</Button>
          </>
        ) : query.data ? <CompanyForm settings={query.data} /> : <Spinner label={t('table.loading')} />}
      </section>
      {query.data?.activity ? <ActivityBlock current={query.data.activity} /> : null}
      {query.data ? <AutomationBlock settings={query.data} /> : null}
      <SecurityBlock />
      {/* тариф, срок и лимиты видны только тем, кто управляет модулями (администратору компании) */}
      {canSeeLicense ? <SubscriptionBlock /> : null}
      {canSeeLicense ? <UsageBlock /> : null}
    </div>
  )
}
