import { useTranslation } from 'react-i18next'
import { Button } from '../../shared/ui/Button'

export type BlockReason = 'blocked' | 'pending' | 'rejected'

/** Полноэкранная заглушка: подписка заблокирована или заявка ещё не подтверждена. Запросов к API нет, только выход. */
export function BlockedPage({ reason = 'blocked', onLogout }: { reason?: BlockReason; onLogout: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-canvas p-4 text-center">
      <h1 className="text-xl font-semibold">{t(reason === 'blocked' ? 'blocked.title' : `blocked.${reason}.title`)}</h1>
      <p className="max-w-md text-sm text-muted">{t(reason === 'blocked' ? 'blocked.text' : `blocked.${reason}.text`)}</p>
      <Button variant="primary" onClick={onLogout}>
        {t('auth.logout')}
      </Button>
    </div>
  )
}
