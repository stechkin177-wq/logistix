import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { useDisconnectWhatsApp, useSaveWhatsApp, useWhatsApp } from './hooks'

/** Вход через WhatsApp: принимаем входящие сообщения, сами ничего не отправляем. */
export function WhatsAppCard({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation()
  const channel = useWhatsApp()
  const save = useSaveWhatsApp()
  const disconnect = useDisconnectWhatsApp()
  const [phone, setPhone] = useState<string | null>(null)
  const [secret, setSecret] = useState('')
  const state = channel.data
  const number = phone ?? state?.phone ?? ''
  const status = !state?.configured ? 'off' : state.webhook_ok ? 'on' : 'partial'
  return (
    <Card>
      <CardHeader title={t('platform.whatsapp.title')} />
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted">{t('platform.whatsapp.intro')}</p>
        {channel.isPending ? <Spinner /> : null}
        {channel.isError ? <Banner kind="error">{errorMessage(channel.error, t)}</Banner> : null}
        {state ? <Badge tone={{ on: 'success', partial: 'warning', off: 'neutral' }[status] as 'success' | 'warning' | 'neutral'}>{t(`platform.whatsapp.${status}`)}</Badge> : null}
        {canManage && state ? (
          <form className="grid gap-3 sm:grid-cols-2" noValidate onSubmit={(e) => { e.preventDefault(); save.mutate({ phone: number, app_secret: secret.trim() }, { onSuccess: () => { setSecret(''); setPhone(null) } }) }}>
            <TextField label={t('platform.whatsapp.phone')} type="tel" value={number} onChange={(e) => { setPhone(e.target.value) }} />
            <TextField label={t('platform.whatsapp.secret')} type="password" autoComplete="new-password" value={secret} onChange={(e) => { setSecret(e.target.value) }} hint={t(state.configured ? 'platform.whatsapp.secretKept' : 'platform.whatsapp.secretHint')} />
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" variant="primary" disabled={save.isPending || !number.trim() || (!secret.trim() && !state.configured)}>{t('common.save')}</Button>
              {state.configured ? <Button variant="dangerSoft" disabled={disconnect.isPending} onClick={() => { disconnect.mutate() }}>{t('platform.telegram.disconnect')}</Button> : null}
            </div>
            {save.isError ? <div className="sm:col-span-2"><Banner kind="error">{errorMessage(save.error, t)}</Banner></div> : null}
          </form>
        ) : null}
        {canManage && state?.configured && !state.webhook_ok ? (
          <div className="space-y-2 rounded-control bg-surface-2 p-3 text-sm">
            <p>{t('platform.whatsapp.step')}</p>
            <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr]">
              <dt className="text-muted">{t('platform.whatsapp.url')}</dt><dd className="select-all break-all font-medium">{state.webhook_url}</dd>
              <dt className="text-muted">{t('platform.whatsapp.verify')}</dt><dd className="select-all break-all font-medium">{state.verify_token}</dd>
            </dl>
          </div>
        ) : null}
      </div>
    </Card>
  )
}
