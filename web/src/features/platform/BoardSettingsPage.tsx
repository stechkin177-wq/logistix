import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { useBoardSettings, useSaveBoardSettings } from './hooks'
import { ManageHeader } from './ManageHeader'

type NumKey = 'ttl_hours' | 'contact_views_per_day' | 'max_active_per_company'
const NUMS: NumKey[] = ['ttl_hours', 'contact_views_per_day', 'max_active_per_company']

/** Доска свободного транспорта: включение, срок жизни публикации и лимиты задаёт владелец платформы. */
export function BoardSettingsPage() {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const canManage = Boolean(session?.permissions.includes('platform.board.manage'))
  const settings = useBoardSettings()
  const save = useSaveBoardSettings()
  const data = settings.data
  return (
    <div className="space-y-3">
      <ManageHeader active="board" />
      <Card>
        <CardHeader title={t('platform.board.title')} />
        <div className="space-y-3 p-4">
          <p className="text-sm text-muted">{t('platform.board.intro')}</p>
          {settings.isPending ? <Spinner /> : null}
          {settings.isError ? <Banner kind="error">{errorMessage(settings.error, t)}</Banner> : null}
          {data ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={data.enabled ? 'success' : 'neutral'}>{data.enabled ? t('platform.board.on') : t('platform.board.off')}</Badge>
                <span className="text-muted">{t('platform.board.active', { count: data.active_count })}</span>
              </div>
              <Checkbox label={t('platform.board.enabled')} checked={data.enabled} disabled={!canManage || save.isPending} onChange={(e) => { save.mutate({ enabled: e.target.checked }) }} />
              <div className="grid gap-3 sm:grid-cols-3">
                {NUMS.map((key) => (
                  <TextField
                    key={`${key}-${String(data[key])}`}
                    label={t(`platform.board.${key}`)}
                    inputMode="numeric"
                    defaultValue={String(data[key])}
                    disabled={!canManage}
                    onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n !== data[key]) save.mutate({ [key]: n }) }}
                  />
                ))}
              </div>
              {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
              {!canManage ? <p className="text-xs text-muted">{t('platform.board.ownerOnly')}</p> : null}
              <p className="text-xs text-muted">{t('platform.board.note')}</p>
            </>
          ) : null}
        </div>
      </Card>
    </div>
  )
}
