import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { TextField } from '../../shared/ui/TextField'
import { Wrench } from '../../shared/ui/icons'
import { useBreakdown } from './hooks'

/** Водитель: «Сообщить о поломке» - заявка на ремонт по технике рейса, офис получает уведомление. */
export function BreakdownButton({ trip }: { trip: number }) {
  const { t } = useTranslation()
  const send = useBreakdown()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [sent, setSent] = useState('')
  const close = () => { setOpen(false); send.reset() }
  return (
    <>
      {sent ? <Banner kind="info">{t('driver.breakdown.sent', { plate: sent })}</Banner> : null}
      <button type="button" onClick={() => { setSent(''); setOpen(true) }} className="flex w-full items-center justify-center gap-2 rounded-card border border-line bg-surface p-3 text-sm font-medium">
        <Wrench className="size-4" aria-hidden="true" />{t('driver.breakdown.title')}
      </button>
      {open ? (
        <Dialog open title={t('driver.breakdown.title')} onClose={close} busy={send.isPending}
          footer={<><Button onClick={close}>{t('common.cancel')}</Button><Button variant="primary" disabled={send.isPending || text.trim() === ''} onClick={() => { send.mutate({ text: text.trim(), trip }, { onSuccess: (r) => { setSent(r.plate); setText(''); close() } }) }}>{t('driver.breakdown.send')}</Button></>}>
          <div className="space-y-2">
            {send.isError ? <Banner kind="error">{errorMessage(send.error, t)}</Banner> : null}
            <p className="text-sm text-muted">{t('driver.breakdown.hint')}</p>
            <TextField label={t('driver.breakdown.text')} required value={text} onChange={(e) => { setText(e.target.value) }} />
          </div>
        </Dialog>
      ) : null}
    </>
  )
}
