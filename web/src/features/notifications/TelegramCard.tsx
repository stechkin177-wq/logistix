import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Spinner } from '../../shared/ui/Spinner'
import { Send } from '../../shared/ui/icons'
import type { TelegramLinkCode } from './api'
import { useCreateTelegramLink, useTelegram, useUnlinkTelegram } from './hooks'

/** Привязка Telegram: код на 10 минут отправляется общему боту платформы; после привязки уведомления идут и в чат. */
export function TelegramCard() {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const [code, setCode] = useState<TelegramLinkCode | null>(null)
  const status = useTelegram(code !== null)
  const create = useCreateTelegramLink()
  const unlink = useUnlinkTelegram()
  const state = status.data
  // привязка прошла: код больше не нужен (сбрасывается при следующем рендере по данным сервера)
  const waiting = code !== null && state?.linked !== true
  return (
    <Card>
      <CardHeader title={t('notifications.telegram.title')} />
      <div className="space-y-3 p-4">
        {status.isPending ? <Spinner /> : null}
        {status.isError ? <Banner kind="error">{errorMessage(status.error, t)}</Banner> : null}
        {state && !state.available ? <p className="text-sm text-muted">{t('notifications.telegram.unavailable')}</p> : null}
        {state?.available && state.linked ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm"><Badge tone="success">{t('notifications.telegram.linked')}</Badge>{state.linked_at ? dateTime(state.linked_at) : null}</span>
            <Button variant="dangerSoft" disabled={unlink.isPending} onClick={() => { unlink.mutate(undefined, { onSuccess: () => { setCode(null) } }) }}>{t('notifications.telegram.unlink')}</Button>
          </div>
        ) : null}
        {state?.available && !state.linked ? (
          <div className="space-y-3">
            <p className="text-sm text-muted">{t('notifications.telegram.hint')}</p>
            {!waiting ? (
              <Button icon={Send} variant="primary" disabled={create.isPending} onClick={() => { create.mutate(undefined, { onSuccess: setCode }) }}>{t('notifications.telegram.link')}</Button>
            ) : (
              <div className="space-y-2 rounded-control border border-line bg-surface-2 p-3" data-testid="telegram-code">
                <p className="text-sm">{t('notifications.telegram.sendCode')}</p>
                <p className="text-3xl font-semibold tracking-widest">{code.code}</p>
                <p className="text-xs text-muted">{t('notifications.telegram.expires', { time: dateTime(code.expires_at) })}</p>
                {code.link ? <a className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline dark:text-brand-300" href={code.link} target="_blank" rel="noopener noreferrer"><Send className="size-4" aria-hidden="true" />{t('notifications.telegram.openBot', { name: code.bot_username })}</a> : null}
                <p className="text-xs text-muted">{t('notifications.telegram.waiting')}</p>
              </div>
            )}
            {create.isError ? <Banner kind="error">{errorMessage(create.error, t)}</Banner> : null}
          </div>
        ) : null}
        {unlink.isError ? <Banner kind="error">{errorMessage(unlink.error, t)}</Banner> : null}
      </div>
    </Card>
  )
}
