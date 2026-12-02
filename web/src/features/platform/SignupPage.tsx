import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { useSaveSignupSettings, useSignupSettings } from './hooks'
import { ManageHeader } from './ManageHeader'

/** Самостоятельная регистрация одиночек: включается осознанно, тариф и суточные лимиты задаёт владелец платформы. */
export function SignupPage() {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const canManage = Boolean(session?.permissions.includes('platform.signup.manage'))
  const settings = useSignupSettings()
  const save = useSaveSignupSettings()
  const data = settings.data
  return (
    <div className="space-y-3">
      <ManageHeader active="signup" />
      <Card>
        <CardHeader title={t('platform.signup.title')} />
        <div className="space-y-3 p-4">
          <p className="text-sm text-muted">{t('platform.signup.intro')}</p>
          {settings.isPending ? <Spinner /> : null}
          {settings.isError ? <Banner kind="error">{errorMessage(settings.error, t)}</Banner> : null}
          {data ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={data.enabled && data.plan_found ? 'success' : data.enabled ? 'warning' : 'neutral'}>
                  {data.enabled && data.plan_found ? t('platform.signup.open') : data.enabled ? t('platform.signup.noPlan') : t('platform.signup.closed')}
                </Badge>
              </div>
              <Checkbox
                label={t('platform.signup.enabled')}
                checked={data.enabled}
                disabled={!canManage || save.isPending}
                onChange={(e) => { save.mutate({ enabled: e.target.checked }) }}
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <Select
                  label={t('platform.signup.plan')}
                  value={data.plan_code}
                  disabled={!canManage || save.isPending}
                  options={data.plans.some((p) => p.code === data.plan_code) ? data.plans.map((p) => ({ value: p.code, label: p.name })) : [{ value: data.plan_code, label: data.plan_code }, ...data.plans.map((p) => ({ value: p.code, label: p.name }))]}
                  onChange={(v) => { save.mutate({ plan_code: v }) }}
                />
                <TextField
                  key={`ip-${String(data.per_ip_per_day)}`}
                  label={t('platform.signup.perIp')}
                  inputMode="numeric"
                  defaultValue={String(data.per_ip_per_day)}
                  disabled={!canManage}
                  onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n !== data.per_ip_per_day) save.mutate({ per_ip_per_day: n }) }}
                />
                <TextField
                  key={`all-${String(data.per_day_total)}`}
                  label={t('platform.signup.perDay')}
                  inputMode="numeric"
                  defaultValue={String(data.per_day_total)}
                  disabled={!canManage}
                  onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n !== data.per_day_total) save.mutate({ per_day_total: n }) }}
                />
              </div>
              {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
              {!canManage ? <p className="text-xs text-muted">{t('platform.signup.ownerOnly')}</p> : null}
              <p className="text-xs text-muted">{t('platform.signup.note')}</p>
            </>
          ) : null}
        </div>
      </Card>
    </div>
  )
}
