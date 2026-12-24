import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { useSaveSignupSettings, useSignupSettings } from './hooks'
import { ManageHeader } from './ManageHeader'

/** Самостоятельная регистрация одиночек и компаний: тарифы, подтверждение и суточные лимиты задаёт владелец платформы. */
export function SignupPage() {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const canManage = Boolean(session?.permissions.includes('platform.signup.manage'))
  const settings = useSignupSettings()
  const save = useSaveSignupSettings()
  const data = settings.data
  const companyTypes = data?.activities.filter((a) => a !== 'solo') ?? []
  return (
    <div className="space-y-3">
      <ManageHeader active="signup" />
      <Card>
        <CardHeader title={t('platform.signup.title')} />
        <div className="space-y-3 p-4">
          {settings.isPending ? <Spinner /> : null}
          {settings.isError ? <Banner kind="error">{errorMessage(settings.error, t)}</Banner> : null}
          {data ? (
            <>
              <h3 className="text-sm font-semibold">{t('platform.signup.soloTitle')}</h3>
              <p className="text-sm text-muted">{t('platform.signup.intro')}</p>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={data.enabled && data.plan_found ? 'success' : data.enabled ? 'warning' : 'neutral'}>
                  {data.enabled && data.plan_found ? t('platform.signup.open') : data.enabled ? t('platform.signup.noPlan') : t('platform.signup.closed')}
                </Badge>
              </div>
              {data.plan_found && data.driver_cabinet === false ? <Banner kind="warning">{t('platform.signup.noCabinet')}</Banner> : null}
              <Checkbox
                label={t('platform.signup.enabled')}
                checked={data.enabled}
                disabled={!canManage || save.isPending}
                onChange={(e) => { save.mutate({ enabled: e.target.checked }) }}
              />
              <div className="sm:w-1/3">
                <Select
                  label={t('platform.signup.plan')}
                  value={data.plan_code}
                  disabled={!canManage || save.isPending}
                  options={data.plans.some((p) => p.code === data.plan_code) ? data.plans.map((p) => ({ value: p.code, label: p.name })) : [{ value: data.plan_code, label: data.plan_code }, ...data.plans.map((p) => ({ value: p.code, label: p.name }))]}
                  onChange={(v) => { save.mutate({ plan_code: v }) }}
                />
              </div>
              <h3 className="border-t border-line pt-4 text-sm font-semibold">{t('platform.signup.companyTitle')}</h3>
              <p className="text-sm text-muted">{t('platform.signup.companyIntro')}</p>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={data.company_enabled && companyTypes.length > 0 ? 'success' : data.company_enabled ? 'warning' : 'neutral'}>
                  {!data.company_enabled ? t('platform.signup.closed') : companyTypes.length > 0 ? t('platform.signup.open') : t('platform.signup.companyNoPlan')}
                </Badge>
                {data.company_enabled && companyTypes.length > 0 ? <span className="text-muted">{companyTypes.map((a) => t(`activity.${a}.name`)).join(', ')}</span> : null}
              </div>
              <div><Checkbox label={t('platform.signup.companyEnabled')} checked={data.company_enabled} disabled={!canManage || save.isPending} onChange={(e) => { save.mutate({ company_enabled: e.target.checked }) }} /></div>
              <div><Checkbox label={t('platform.signup.companyApproval')} checked={data.company_approval} disabled={!canManage || save.isPending} onChange={(e) => { save.mutate({ company_approval: e.target.checked }) }} /></div>
              <div><Checkbox label={t('platform.signup.egov')} checked={data.egov_enabled === true} disabled={!canManage || save.isPending} onChange={(e) => { save.mutate({ egov_enabled: e.target.checked }) }} /></div>
              <div className="sm:w-1/3">
                <Select
                  label={t('platform.signup.companyPlan')}
                  value={data.company_plan_code}
                  placeholder={t('platform.signup.defaultPlan')}
                  disabled={!canManage || save.isPending}
                  options={data.plans.map((p) => ({ value: p.code, label: p.name }))}
                  onChange={(v) => { save.mutate({ company_plan_code: v }) }}
                />
              </div>
              <h3 className="border-t border-line pt-4 text-sm font-semibold">{t('platform.signup.limitsTitle')}</h3>
              <div className="grid gap-3 sm:grid-cols-3">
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
              <h3 className="border-t border-line pt-4 text-sm font-semibold">{t('platform.signup.termsTitle')}</h3>
              <TextArea
                key={`terms-${String(data.terms_text.length)}`}
                label={t('platform.signup.terms')}
                hint={t('platform.signup.termsHint')}
                rows={8}
                defaultValue={data.terms_text}
                disabled={!canManage}
                onBlur={(e) => { if (e.target.value.trim() !== data.terms_text) save.mutate({ terms_text: e.target.value }) }}
              />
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
