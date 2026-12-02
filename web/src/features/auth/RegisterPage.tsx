import { useEffect, useState, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import { useAuth } from '../../shared/auth/useAuth'
import { useSession } from '../../shared/auth/useSession'
import { holdLightTheme } from '../../shared/branding/applyBranding'
import { useBranding } from '../../shared/branding/useBranding'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Input } from '../../shared/ui/Input'
import { Spinner } from '../../shared/ui/Spinner'

/** Открыта ли самостоятельная регистрация (решает платформа); ответ публичный. */
export const useSignupOpen = () => useQuery({ queryKey: ['signup', 'open'], queryFn: ({ signal }) => api.get<{ open: boolean }>('/auth/signup/', undefined, { auth: false, signal }), staleTime: 60_000 })

function errorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'network_error') return 'errors.network'
    if (error.status === 429) return 'register.limited'
    if (error.status === 403) return 'register.closed'
    if (error.status >= 500) return 'errors.server'
  }
  return 'errors.unknown'
}

/** Регистрация одиночки: имя, телефон, пароль, номер тягача; после неё сразу вход в приложение водителя. */
export function RegisterPage() {
  const { t } = useTranslation()
  const { login } = useAuth()
  const { status } = useSession()
  const navigate = useNavigate()
  const branding = useBranding()
  const open = useSignupOpen()
  const [form, setForm] = useState({ full_name: '', phone: '', password: '', company_name: '', plate: '', trailer_plate: '' })
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  useEffect(() => {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 767px)').matches) return
    return holdLightTheme()
  }, [])
  if (status === 'authenticated' && !busy) return <Navigate to="/" replace />
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => { setForm({ ...form, [key]: event.target.value }) }
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault()
    setBusy(true)
    setFormError(null)
    setFieldErrors({})
    try {
      await api.post('/auth/signup/', { ...form, consent }, { auth: false })
      await login(form.phone.trim(), form.password)
      void navigate('/driver', { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.status === 400 && Object.keys(error.fields).length > 0) setFieldErrors(error.fields)
      else setFormError(t(errorKey(error)))
    } finally {
      setBusy(false)
    }
  }
  const ready = form.full_name.trim().length >= 2 && form.phone.trim() !== '' && form.password !== '' && consent
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-sm space-y-4 rounded-card border border-line bg-surface p-7 shadow-pop">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="inline-flex size-9 items-center justify-center rounded-md bg-brand-600 text-sm font-bold text-brand-fg">{branding.app_name.charAt(0).toUpperCase()}</span>
          <h1 className="text-lg font-semibold">{branding.app_name}</h1>
        </div>
        {open.isPending ? <Spinner /> : null}
        {open.data && !open.data.open ? <Banner kind="info">{t('register.closed')}</Banner> : null}
        {open.data?.open ? (
          <form className="space-y-3" noValidate onSubmit={(e) => void submit(e)}>
            <p className="text-sm text-muted">{t('register.intro')}</p>
            {formError ? <Banner kind="error">{formError}</Banner> : null}
            <Input label={t('register.fullName')} name="full_name" autoComplete="name" required value={form.full_name} error={fieldErrors.full_name?.join(' ')} onChange={set('full_name')} />
            <Input label={t('register.phone')} name="phone" type="tel" autoComplete="tel" required value={form.phone} error={fieldErrors.phone?.join(' ')} onChange={set('phone')} />
            <Input label={t('register.password')} name="password" type="password" autoComplete="new-password" required value={form.password} error={fieldErrors.password?.join(' ')} onChange={set('password')} />
            <Input label={t('register.company')} name="company_name" value={form.company_name} error={fieldErrors.company_name?.join(' ')} onChange={set('company_name')} />
            <div className="grid grid-cols-2 gap-2">
              <Input label={t('register.plate')} name="plate" value={form.plate} error={fieldErrors.plate?.join(' ')} onChange={set('plate')} />
              <Input label={t('register.trailer')} name="trailer_plate" value={form.trailer_plate} onChange={set('trailer_plate')} />
            </div>
            <Checkbox label={t('register.consent')} checked={consent} onChange={(e) => { setConsent(e.target.checked) }} />
            {fieldErrors.consent ? <p className="text-xs text-red-700">{fieldErrors.consent.join(' ')}</p> : null}
            <Button type="submit" variant="primary" className="w-full" disabled={busy || !ready}>{busy ? t('common.loading') : t('register.submit')}</Button>
          </form>
        ) : null}
        <p className="text-center text-sm"><Link className="text-brand-700 underline" to="/login">{t('register.haveAccount')}</Link></p>
      </div>
    </div>
  )
}
