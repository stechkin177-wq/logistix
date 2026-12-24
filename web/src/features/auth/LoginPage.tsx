import { useState, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { ApiError } from '../../shared/api/errors'
import { safeRedirect } from '../../shared/auth/redirect'
import { useAuth } from '../../shared/auth/useAuth'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Lock } from '../../shared/ui/icons'
import { Input } from '../../shared/ui/Input'
import { Spinner } from '../../shared/ui/Spinner'
import { EntryLayout, EntryTitle } from './EntryLayout'
import { CHANNEL_CLASS, CHANNEL_NAME, ChannelIcon, ENTRY_BUTTON, loadAttempt, saveAttempt, startAttempt, type Attempt, type Channel, type CheckResult } from './messenger'
import { MessengerWait } from './MessengerWait'
import { useSignupOpen } from './RegisterPage'
import { TotpStep } from './TotpStep'

function loginErrorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'network_error') return 'errors.network'
    if (error.status === 401) return 'auth.invalidCredentials'
    if (error.status === 429) return 'errors.tooMany'
    if (error.status >= 500) return 'errors.server'
    if (error.status === 403) return 'auth.noCompany'
  }
  return 'errors.unknown'
}

const LINK = 'mx-auto block w-fit rounded text-center text-sm font-semibold text-brand-700 outline-brand-500 hover:underline focus-visible:outline-2 dark:text-brand-300'

export function LoginPage() {
  const { t } = useTranslation()
  const { login, acceptLogin, completeTotp, context, hasTokens } = useAuth()
  const { status } = useSession()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const signupOpen = useSignupOpen()
  const [loginValue, setLoginValue] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [totp, setTotp] = useState<{ challenge: string; setup: boolean } | null>(null)

  const [byPassword, setByPassword] = useState(false)
  // незаконченная попытка продолжается после перезагрузки; подтверждённая ждёт анкету на /register
  const [attempt, setAttempt] = useState<Attempt | null>(() => { const saved = loadAttempt(); return saved?.phone ? null : saved })

  const target = safeRedirect(params.get('next'))
  if (hasTokens && context === 'platform' && !busy) return <Navigate to="/platform" replace />
  if (status === 'authenticated' && !busy) return <Navigate to={target} replace />

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault()
    setBusy(true)
    setFormError(null)
    setFieldErrors({})
    try {
      const result = await login(loginValue.trim(), password)
      if (result.kind === 'totp') {
        setPassword('') // пароль больше не нужен; дальше только код
        setTotp({ challenge: result.challenge, setup: result.setup })
        return
      }
      // платформенная роль -> Центр управления; остальные -> компания (или страница из ?next=)
      void navigate(result.context === 'platform' ? '/platform' : target, { replace: true })
    } catch (error) {
      // subscription_blocked обрабатывает AuthProvider (экран «Доступ приостановлен»)
      if (error instanceof ApiError && ['subscription_blocked', 'company_pending', 'company_rejected'].includes(error.code)) return
      if (error instanceof ApiError && error.status === 400 && Object.keys(error.fields).length > 0) {
        setFieldErrors(error.fields)
      } else {
        setFormError(t(loginErrorKey(error)))
      }
    } finally {
      setBusy(false)
    }
  }

  const setCurrent = (next: Attempt | null) => { saveAttempt(next); setAttempt(next) }
  const start = async (channel: Channel) => {
    setBusy(true)
    setFormError(null)
    // окно открываем сразу по нажатию: после ответа сервера браузер принял бы его за рекламу
    const tab = window.open('', '_blank')
    try {
      const { secret, link } = await startAttempt(channel)
      setCurrent({ secret, link, channel })
      if (tab) {
        tab.opener = null
        tab.location.href = link
      }
    } catch (error) {
      tab?.close()
      setFormError(t(loginErrorKey(error)))
    } finally {
      setBusy(false)
    }
  }
  const onResult = async (result: Exclude<CheckResult, { status: 'waiting' }>) => {
    if (result.status === 'new') {
      if (signupOpen.data?.open) {
        if (attempt) saveAttempt({ ...attempt, phone: result.phone })
        void navigate('/register')
        return
      }
      setCurrent(null)
      setFormError(t('auth.unknownPhone', { phone: result.phone }))
      return
    }
    setCurrent(null)
    if (result.status === undefined) {
      setBusy(true)
      try {
        await acceptLogin(result)
        void navigate(target, { replace: true })
      } catch (error) {
        setFormError(t(loginErrorKey(error)))
      } finally {
        setBusy(false)
      }
      return
    }
    if (result.status === 'password') setByPassword(true)
    setFormError(t(result.status === 'failed' ? `auth.failed.${result.reason}` : result.status === 'password' ? 'auth.passwordOnly' : 'auth.expired'))
  }

  const channels = signupOpen.data?.channels ?? []
  const open = Boolean(signupOpen.data?.open)
  const passwordForm = byPassword || channels.length === 0

  if (totp) {
    return (
      <EntryLayout>
        <TotpStep
          challenge={totp.challenge}
          setup={totp.setup}
          onSubmit={async (code) => {
            await completeTotp(totp.challenge, code)
            void navigate('/platform', { replace: true })
          }}
          onExpired={() => { setTotp(null); setFormError(t('auth.totpExpired')) }}
        />
      </EntryLayout>
    )
  }
  if (attempt) {
    return (
      <EntryLayout>
        <MessengerWait
          attempt={attempt}
          onResult={(result) => void onResult(result)}
          onError={(error) => { setCurrent(null); setFormError(t(loginErrorKey(error))) }}
          onCancel={() => { setCurrent(null) }}
        />
      </EntryLayout>
    )
  }
  if (signupOpen.isPending) return <EntryLayout><Spinner label={t('common.loading')} /></EntryLayout>
  return (
    <EntryLayout>
      {passwordForm ? (
        <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
          <EntryTitle title={t('auth.title')} text={channels.length > 0 ? t('auth.passwordHint') : undefined} />
          {formError ? <Banner kind="error">{formError}</Banner> : null}
          <Input
            label={t('auth.login')}
            name="login"
            autoComplete="username"
            autoFocus
            className="h-12! rounded-xl!"
            value={loginValue}
            error={fieldErrors.login?.join(' ')}
            onChange={(event) => { setLoginValue(event.target.value) }}
          />
          <Input
            label={t('auth.password')}
            name="password"
            type="password"
            autoComplete="current-password"
            className="h-12! rounded-xl!"
            value={password}
            error={fieldErrors.password?.join(' ')}
            onChange={(event) => { setPassword(event.target.value) }}
          />
          <Button type="submit" variant="primary" className="h-12! w-full rounded-xl! text-[0.9375rem]!" disabled={busy || !loginValue || !password}>
            {busy ? t('common.loading') : t('auth.submit')}
          </Button>
          {channels.length > 0
            ? <button type="button" className={LINK} onClick={() => { setByPassword(false); setFormError(null) }}>{t('auth.otherWay')}</button>
            : open ? <Link className={LINK} to="/register">{t('register.link')}</Link> : null}
        </form>
      ) : (
        <>
          <EntryTitle title={t(open ? 'auth.entryTitle' : 'auth.title')} text={t('auth.entryText')} />
          {formError ? <Banner kind="error">{formError}</Banner> : null}
          <div className="space-y-2.5">
            {channels.map((channel) => (
              <button key={channel} type="button" disabled={busy} onClick={() => void start(channel)} className={`${ENTRY_BUTTON} ${CHANNEL_CLASS[channel]}`}>
                <ChannelIcon channel={channel} />{t('auth.via', { name: CHANNEL_NAME[channel] })}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{t('auth.or')}</div>
          <button type="button" onClick={() => { setByPassword(true); setFormError(null) }} className={`${ENTRY_BUTTON} border border-line text-ink hover:bg-surface-2`}>
            <Lock className="size-4.5" aria-hidden="true" />{t('auth.byPassword')}
          </button>
          {open ? <Link className={LINK} to="/register">{t('auth.noMessenger')}</Link> : null}
        </>
      )}
    </EntryLayout>
  )
}
