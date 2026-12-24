import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../../shared/api/errors'
import { Spinner } from '../../shared/ui/Spinner'
import { EntryTitle } from './EntryLayout'
import { CHANNEL_CLASS, CHANNEL_NAME, ChannelIcon, ENTRY_BUTTON, checkAttempt, type Attempt, type CheckResult } from './messenger'

const POLL_MS = 2000

/** Ожидание подтверждения из мессенджера: опрос раз в 2 секунды, при возврате на вкладку - сразу. */
export function MessengerWait({ attempt, onResult, onError, onCancel }: { attempt: Attempt; onError: (error: ApiError) => void; onResult: (result: Exclude<CheckResult, { status: 'waiting' }>) => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const name = CHANNEL_NAME[attempt.channel]
  const report = useRef({ onResult, onError })
  useEffect(() => { report.current = { onResult, onError } }, [onResult, onError])

  useEffect(() => {
    let stopped = false
    let busy = false
    const check = async () => {
      if (stopped || busy || document.hidden) return
      busy = true
      try {
        const result = await checkAttempt(attempt.secret)
        if (stopped) return // eslint-disable-line @typescript-eslint/no-unnecessary-condition -- меняется за время запроса
        if (result.status !== 'waiting') {
          stopped = true
          report.current.onResult(result)
        }
      } catch (error) {
        // отказ сервера окончателен; пропала сеть - повторим на следующем шаге
        if (!stopped && error instanceof ApiError && error.status === 403) {
          stopped = true
          report.current.onError(error)
        }
      } finally {
        busy = false
      }
    }
    const timer = window.setInterval(() => void check(), POLL_MS)
    const onShow = () => void check()
    document.addEventListener('visibilitychange', onShow)
    void check()
    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [attempt.secret])

  return (
    <>
      <EntryTitle title={t('auth.waitTitle', { name })} text={t(`auth.wait.${attempt.channel}`)} />
      <div role="status" className="flex items-center gap-3 rounded-xl bg-surface-2 px-4 py-3 text-sm"><Spinner />{t('auth.waiting')}</div>
      <div className="space-y-2.5">
        <a href={attempt.link} target="_blank" rel="noopener noreferrer" className={`${ENTRY_BUTTON} ${CHANNEL_CLASS[attempt.channel]}`}><ChannelIcon channel={attempt.channel} />{t('auth.openMessenger', { name })}</a>
        <button type="button" onClick={onCancel} className={`${ENTRY_BUTTON} border border-line text-ink hover:bg-surface-2`}>{t('auth.otherWay')}</button>
      </div>
    </>
  )
}
