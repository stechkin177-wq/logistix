import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { ArrowRight, Building2, CarFront, CircleCheck, FileStack, Hash, Landmark, Mail, ShieldCheck, UserRound, Users, type LucideIcon } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { flattenNav, isAllowed } from '../../layout/nav'
import { useCompanySetup, useDismissSetup } from './hooks'

/** Шаг мастера: значок и страница, где шаг выполняется (путь проверяется по меню: права и модули учитываются). */
const STEP_META: Record<string, { icon: LucideIcon; path: string }> = {
  legal_entity: { icon: Landmark, path: '/settings/legal-entity' },
  templates: { icon: FileStack, path: '/settings/document-templates' },
  staff: { icon: Users, path: '/settings/users' },
  mail: { icon: Mail, path: '/settings/mail' },
  numbering: { icon: Hash, path: '/settings/numbering' },
  vehicles: { icon: CarFront, path: '/vehicles' },
  drivers: { icon: UserRound, path: '/drivers' },
  roles: { icon: ShieldCheck, path: '/settings/roles' },
}

/** «Настройка компании»: несколько шагов первого запуска с прогрессом; набор шагов зависит от профиля деятельности. */
export function WelcomePage() {
  const { t } = useTranslation()
  const { session } = useSession()
  const navigate = useNavigate()
  const setup = useCompanySetup()
  const dismiss = useDismissSetup()
  const data = setup.data
  const percent = data && data.total > 0 ? Math.round((data.done_count / data.total) * 100) : 0
  const navItems = flattenNav()
  const canGo = (path: string): boolean => {
    const item = navItems.find((i) => i.path === path)
    return item !== undefined && session !== undefined && isAllowed(item, session)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader icon={Building2} title={t('welcome.title')} subtitle={session?.company.name} />
      <p className="text-sm text-muted">{t('welcome.intro')}</p>
      {setup.isPending ? <Spinner label={t('common.loading')} /> : null}
      {setup.isError ? <Banner kind="error">{errorMessage(setup.error, t)}</Banner> : null}
      {data ? (
        <>
          <section aria-label={t('welcome.progress')} className="rounded-card border border-line bg-surface p-4 shadow-card">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-medium">{t('welcome.ready', { done: data.done_count, total: data.total })}</span>
              <span className="text-muted">{percent} %</span>
            </div>
            <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t('welcome.progress')} className="h-2 rounded bg-slate-100 dark:bg-slate-800">
              <div className="h-2 rounded bg-brand-500 transition-all" style={{ width: `${String(percent)}%` }} />
            </div>
          </section>
          <ol className="space-y-2">
            {data.steps.map((step) => {
              const meta = STEP_META[step.key]
              const Icon = step.done ? CircleCheck : (meta?.icon ?? Building2)
              return (
                <li key={step.key} className="flex items-start gap-3 rounded-card border border-line bg-surface p-4 shadow-card">
                  <Icon className={`mt-0.5 size-5 shrink-0 ${step.done ? 'text-emerald-600' : 'text-muted'}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {t(`welcome.steps.${step.key}.title`)}
                      {step.done ? <span className="rounded border border-emerald-300 bg-emerald-50 px-1.5 text-[11px] font-medium uppercase text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">{t('welcome.done')}</span> : null}
                    </p>
                    <p className="text-sm text-muted">{t(`welcome.steps.${step.key}.text`)}</p>
                  </div>
                  {meta && canGo(meta.path) ? (
                    <Link to={meta.path} className="inline-flex shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-2">
                      {step.done ? t('welcome.open') : t('welcome.go')}
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  ) : null}
                </li>
              )
            })}
          </ol>
          <p className="text-xs text-muted">{t('welcome.later')}</p>
          <div className="flex justify-end">
            <Button
              variant="primary"
              disabled={dismiss.isPending}
              onClick={() => { dismiss.mutate(undefined, { onSuccess: () => { void navigate('/') } }) }}
            >
              {t('welcome.finish')}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  )
}
