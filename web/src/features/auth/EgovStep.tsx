import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, ShieldCheck } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { checkEgov, runEgov, type EgovAttempt, type EgovCheck, type EgovSigned } from './egov'
import { EntryTitle } from './EntryLayout'
import { ENTRY_BUTTON } from './messenger'

const POLL_MS = 2000
const RESTART_MS = 10_000
const FRESH_MS = 60_000
const PRIMARY = `${ENTRY_BUTTON} bg-brand-600 text-white hover:bg-brand-700`
const PLAIN = `${ENTRY_BUTTON} border border-line text-ink hover:bg-surface-2`

/** Выбор: подписать через eGov (доступ сразу) или заполнить анкету самому (доступ после проверки). */
export function EgovChoice({ busy, onStart, onManual }: { busy: boolean; onStart: () => void; onManual: () => void }) {
  const { t } = useTranslation()
  return (
    <>
      <div className="space-y-3">
        <button type="button" disabled={busy} onClick={onStart} className={PRIMARY}><ShieldCheck className="size-5 shrink-0" aria-hidden="true" />{t('register.egovButton')}</button>
        <p className="text-sm text-muted">{t('register.egovKeys')}</p>
      </div>
      <div className="flex items-center gap-3 text-sm text-muted"><i className="h-px grow bg-line" />{t('register.orLine')}<i className="h-px grow bg-line" /></div>
      <div className="space-y-2 text-center">
        <button type="button" onClick={onManual} className={PLAIN}>{t('register.manual')}</button>
        <p className="text-sm text-muted">{t('register.manualText')}</p>
      </div>
    </>
  )
}

function useSecondsLeft(until: string) {
  const left = () => Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(left)
  useEffect(() => {
    const timer = window.setInterval(() => { setSeconds(left()) }, 1000)
    return () => { window.clearInterval(timer) }
  })
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`
}

/** Ожидание подписи: на компьютере QR, на телефоне кнопки приложений. Подпись ждёт сервер, здесь только опрос. */
export function EgovWait({ attempt, onResult, onManual }: { attempt: EgovAttempt; onResult: (result: Exclude<EgovCheck, { status: 'waiting' }>) => void; onManual: () => void }) {
  const { t } = useTranslation()
  const [opened, setOpened] = useState(false)
  const left = useSecondsLeft(attempt.expires_at)
  const report = useRef(onResult)
  const ranAt = useRef(0)
  useEffect(() => { report.current = onResult }, [onResult])
  useEffect(() => {
    let stopped = false
    let busy = false
    const check = async () => {
      if (stopped || busy || document.hidden) return
      busy = true
      try {
        const result = await checkEgov(attempt.secret)
        if (stopped) return // eslint-disable-line @typescript-eslint/no-unnecessary-condition -- меняется за время запроса
        if (result.status !== 'waiting') {
          stopped = true
          report.current(result)
          return
        }
        setOpened(result.opened)
        if (!result.running && Date.now() - ranAt.current > RESTART_MS) {
          ranAt.current = Date.now()
          runEgov(attempt.secret)
        }
      } catch { /* пропала сеть: повторим на следующем шаге */ } finally {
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

  // сервер ждёт около четырёх минут; перед уходом в приложение начинаем заново, только если ожидание уже не свежее
  const leave = () => {
    if (opened || Date.now() - ranAt.current < FRESH_MS) return
    ranAt.current = Date.now()
    runEgov(attempt.secret)
  }
  const app = (href: string, name: string, note: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={leave} className={`${PRIMARY} h-14! flex-col gap-0! leading-tight`}>
      <span>{name}</span><span className="text-xs font-normal">{note}</span>
    </a>
  )
  return (
    <div className="space-y-6 text-center">
      <div className="md:hidden"><EntryTitle title={t('register.egovWait')} text={t('register.egovWaitText')} /></div>
      <div className="max-md:hidden"><EntryTitle title={t('register.egovWait')} text={t('register.egovScan')} /></div>
      <div className="space-y-2.5 md:hidden">
        {app(attempt.business, 'eGov Business', t('register.forCompany'))}
        {app(attempt.mobile, 'eGov Mobile', t('register.forPerson'))}
      </div>
      <img src={attempt.qr} alt={t('register.egovQr')} className={`mx-auto size-56 rounded-xl bg-white p-2 max-md:hidden ${opened ? 'opacity-20' : ''}`} />
      <p role="status" className="flex items-center justify-center gap-3 text-sm text-muted"><Spinner /><span>{t(opened ? 'register.egovOpened' : 'register.egovWaiting')}</span><span aria-hidden="true" className="tabular-nums">{left}</span></p>
      <button type="button" onClick={onManual} className="mx-auto block rounded text-sm font-semibold text-brand-700 outline-brand-500 hover:underline focus-visible:outline-2 dark:text-brand-300">{t('register.manual')}</button>
    </div>
  )
}

/** Данные из сертификата: показываем, но менять не даём. */
export function SignedCard({ signed }: { signed: EgovSigned }) {
  const { t } = useTranslation()
  const rows = [
    ...(signed.company_name ? [[t('register.signedCompany'), signed.company_name]] : []),
    [t(signed.company ? 'register.signedBin' : 'register.iin'), signed.bin],
    [t('register.signedName'), signed.full_name],
  ]
  return (
    <section aria-label={t('register.signed')} className="space-y-2.5 rounded-xl border border-emerald-300 p-4 dark:border-emerald-800">
      <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300"><ShieldCheck className="size-4.5 shrink-0" aria-hidden="true" />{t('register.signed')}</p>
      <dl className="space-y-2">
        {rows.map(([name, value]) => <div key={name}><dt className="text-xs text-muted">{name}</dt><dd className="font-semibold break-words">{value}</dd></div>)}
      </dl>
      <p className="flex items-center gap-1.5 text-xs text-muted"><Lock className="size-3.5 shrink-0" aria-hidden="true" />{t('register.locked')}</p>
    </section>
  )
}
