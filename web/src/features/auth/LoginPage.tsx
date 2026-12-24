import { useState, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { ApiError } from '../../shared/api/errors'
import { safeRedirect } from '../../shared/auth/redirect'
import { useAuth } from '../../shared/auth/useAuth'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Input } from '../../shared/ui/Input'
import { isFullPhone, usePhoneMask } from '../../shared/ui/phoneMask'
import { Spinner } from '../../shared/ui/Spinner'
import { EntryLayout, EntryTitle } from './EntryLayout'
import { loginErrorKey } from './loginError'
import { CHANNEL_CLASS, CHANNEL_NAME, ChannelIcon, ENTRY_BUTTON } from './messenger'
import { MessengerWait } from './MessengerWait'
import { useSignupOpen } from './RegisterPage'
import { TotpStep } from './TotpStep'
import { useMessengerEntry } from './useMessengerEntry'

const LINK = 'rounded font-semibold text-brand-700 outline-brand-500 hover:underline focus-visible:outline-2 dark:text-brand-300'

/** Вход по телефону. `email` - служебный адрес /login/email для прежних аккаунтов без телефона. */
export function LoginPage({ email = false }: { email?: boolean }) {
  const { t } = useTranslation()
  const { login, completeTotp, context, hasTokens } = useAuth()
  const { status } = useSession()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const signupOpen = useSignupOpen()
  const [loginValue, setLoginValue] = useState('')
  const phone = usePhoneMask(loginValue, setLoginValue)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [totp, setTotp] = useState<{ challenge: string; setup: boolean } | null>(null)

  const [newPhone, setNewPhone] = useState<string | null>(null)
  const target = safeRedirect(params.get('next'))
  const messenger = useMessengerEntry({
    onNew: ({ phone }) => { setNewPhone(phone) },
    onLogin: () => { void navigate(target, { replace: true }) },
  })
  if (hasTokens && context === 'platform' && !busy) return <Navigate to="/platform" replace />
  if (status === 'authenticated' && !busy && !messenger.busy) return <Navigate to={target} replace />

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault()
    setBusy(true)
    setFormError(null)
    messenger.setError(null)
    setNewPhone(null)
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

  const channels = signupOpen.data?.channels ?? []
  const open = Boolean(signupOpen.data?.open)
  const error = formError ?? messenger.error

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
  if (messenger.attempt) return <EntryLayout><MessengerWait attempt={messenger.attempt} {...messenger.wait} /></EntryLayout>
  if (signupOpen.isPending) return <EntryLayout><Spinner label={t('common.loading')} /></EntryLayout>
  return (
    <EntryLayout>
      <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
        <EntryTitle title={t('auth.title')} />
        {error ? <Banner kind="error">{error}</Banner> : null}
        {newPhone ? (
          <Banner kind="info">
            {open
              ? <>{t('auth.noAccountYet', { phone: newPhone })} <Link className={LINK} to="/register">{t('register.link')}</Link></>
              : t('auth.unknownPhone', { phone: newPhone })}
          </Banner>
        ) : null}
        <Input
          {...(email ? { type: 'email', value: loginValue, onChange: (event: { target: { value: string } }) => { setLoginValue(event.target.value) } } : phone)}
          label={t(email ? 'auth.email' : 'auth.login')}
          name="login"
          autoComplete="username"
          autoFocus
          className="h-12! rounded-xl!"
          error={fieldErrors.login?.join(' ')}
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
        <Button type="submit" variant="primary" className="h-12! w-full rounded-xl! text-[0.9375rem]!" disabled={busy || !(email ? loginValue : isFullPhone(loginValue)) || !password}>
          {busy ? t('common.loading') : t('auth.submit')}
        </Button>
        {channels.length > 0 ? (
          <>
            <div className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{t('auth.orVia')}</div>
            <div className="flex gap-2.5">
              {channels.map((channel) => (
                <button key={channel} type="button" disabled={messenger.busy} title={t('auth.via', { name: CHANNEL_NAME[channel] })} aria-label={t('auth.via', { name: CHANNEL_NAME[channel] })} onClick={() => { setFormError(null); setNewPhone(null); void messenger.start(channel) }} className={`${ENTRY_BUTTON} ${CHANNEL_CLASS[channel]}`}>
                  <ChannelIcon channel={channel} />
                </button>
              ))}
            </div>
          </>
        ) : null}
        {open ? <p className="pt-2 text-center text-sm text-muted">{t('auth.noAccount')} <Link className={LINK} to="/register">{t('register.link')}</Link></p> : null}
      </form>
    </EntryLayout>
  )
}
