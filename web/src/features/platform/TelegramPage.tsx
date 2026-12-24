import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { useConnectTelegramBot, useDisconnectTelegramBot, useTelegramBot } from './hooks'
import { ManageHeader } from './ManageHeader'
import { WhatsAppCard } from './WhatsAppCard'

/** Общий Telegram-бот платформы: токен вводит владелец (он не показывается обратно), вебхук ставится сам. */
export function TelegramPage() {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const canManage = Boolean(session?.permissions.includes('platform.telegram.manage'))
  const bot = useTelegramBot()
  const connect = useConnectTelegramBot()
  const disconnect = useDisconnectTelegramBot()
  const [token, setToken] = useState('')
  const state = bot.data
  return (
    <div className="space-y-3">
      <ManageHeader active="telegram" />
      <Card>
        <CardHeader title={t('platform.telegram.title')} />
        <div className="space-y-3 p-4">
          <p className="text-sm text-muted">{t('platform.telegram.intro')}</p>
          {bot.isPending ? <Spinner /> : null}
          {bot.isError ? <Banner kind="error">{errorMessage(bot.error, t)}</Banner> : null}
          {state ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={state.configured && state.webhook_ok ? 'success' : state.configured ? 'warning' : 'neutral'}>
                {state.configured && state.webhook_ok ? t('platform.telegram.on') : state.configured ? t('platform.telegram.partial') : t('platform.telegram.off')}
              </Badge>
              {state.bot_username ? <span>@{state.bot_username}</span> : null}
              {state.last_error ? <span className="text-red-700 dark:text-red-300">{state.last_error}</span> : null}
            </div>
          ) : null}
          {canManage ? (
            <form className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end" noValidate onSubmit={(e) => { e.preventDefault(); if (token.trim()) connect.mutate(token.trim(), { onSuccess: () => { setToken('') } }) }}>
              <TextField label={t('platform.telegram.token')} type="password" autoComplete="new-password" value={token} onChange={(e) => { setToken(e.target.value) }} hint={state?.configured ? t('platform.telegram.tokenKept') : t('platform.telegram.tokenHint')} />
              <div className="flex gap-2">
                <Button type="submit" variant="primary" disabled={connect.isPending || !token.trim()}>{connect.isPending ? t('platform.telegram.connecting') : t('platform.telegram.connect')}</Button>
                {state?.configured ? <Button variant="dangerSoft" disabled={disconnect.isPending} onClick={() => { disconnect.mutate() }}>{t('platform.telegram.disconnect')}</Button> : null}
              </div>
              {connect.isError ? <div className="sm:col-span-2"><Banner kind="error">{errorMessage(connect.error, t)}</Banner></div> : null}
              {connect.isSuccess ? <div className="sm:col-span-2"><Banner kind="info">{t('platform.telegram.connected')}</Banner></div> : null}
            </form>
          ) : <p className="text-xs text-muted">{t('platform.telegram.ownerOnly')}</p>}
        </div>
      </Card>
      <WhatsAppCard canManage={canManage} />
    </div>
  )
}
