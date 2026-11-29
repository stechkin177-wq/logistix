import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Spinner } from '../../shared/ui/Spinner'
import { Bell } from '../../shared/ui/icons'
import { TelegramCard } from './TelegramCard'
import { usePreferences, useRules, useSavePreferences, useSaveRule } from './hooks'

/** Личные настройки: какими каналами получать уведомления (у каждого пользователя свои). */
export function PreferencesCard() {
  const { t } = useTranslation()
  const prefs = usePreferences()
  const save = useSavePreferences()
  return (
    <Card>
      <CardHeader title={t('notifications.prefsTitle')} />
      <div className="flex flex-col items-start gap-2 p-4">
        {prefs.isPending ? <Spinner /> : null}
        {prefs.isError ? <Banner kind="error">{errorMessage(prefs.error, t)}</Banner> : null}
        {prefs.data ? (
          <>
            <Checkbox label={t('notifications.channelApp')} checked={prefs.data.channel_app} disabled={save.isPending} onChange={(e) => { save.mutate({ ...prefs.data, channel_app: e.target.checked }) }} />
            <Checkbox label={t('notifications.channelTelegram')} checked={prefs.data.channel_telegram} disabled={save.isPending} onChange={(e) => { save.mutate({ ...prefs.data, channel_telegram: e.target.checked }) }} />
          </>
        ) : null}
        {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
      </div>
    </Card>
  )
}

function RulesCard() {
  const { t } = useTranslation()
  const rules = useRules(true)
  const save = useSaveRule()
  return (
    <Card>
      <CardHeader title={t('notifications.rulesTitle')} />
      <p className="px-4 pt-3 text-xs text-muted">{t('notifications.rulesHint')}</p>
      {rules.isError ? <div className="p-4"><Banner kind="error">{errorMessage(rules.error, t)}</Banner></div> : null}
      {rules.isPending ? <div className="p-4"><Spinner /></div> : null}
      <ul>
        {rules.data?.results.map((r) => (
          <li key={r.event} className="grid gap-2 border-t border-line p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-center" data-testid="rule-row">
            <div>
              <p className="text-sm font-medium">{t(`notifications.events.${r.event}.name`, r.name)}</p>
              <p className="text-xs text-muted">{t(`notifications.audience.${r.audience}`)}</p>
            </div>
            <Checkbox label={t('notifications.ruleEnabled')} checked={r.enabled} disabled={save.isPending} onChange={(e) => { save.mutate({ event: r.event, enabled: e.target.checked }) }} />
            <Checkbox label={t('notifications.channelAppShort')} checked={r.channel_app} disabled={save.isPending || !r.enabled} onChange={(e) => { save.mutate({ event: r.event, channel_app: e.target.checked }) }} />
            <Checkbox label={t('notifications.channelTelegramShort')} checked={r.channel_telegram} disabled={save.isPending || !r.enabled} onChange={(e) => { save.mutate({ event: r.event, channel_telegram: e.target.checked }) }} />
          </li>
        ))}
      </ul>
      {save.isError ? <div className="p-4"><Banner kind="error">{errorMessage(save.error, t)}</Banner></div> : null}
    </Card>
  )
}

/** Настройки уведомлений: личные каналы у всех; правила компании - при праве notifications.manage. */
export function NotificationSettingsPage() {
  const { t } = useTranslation()
  const { session } = useSession()
  const canManage = Boolean(session?.permissions.includes('notifications.manage'))
  return (
    <div className="space-y-3">
      <PageHeader icon={Bell} title={t('notifications.settingsTitle')} />
      <PreferencesCard />
      <TelegramCard />
      {canManage ? <RulesCard /> : null}
    </div>
  )
}
