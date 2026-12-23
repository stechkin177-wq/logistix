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
import { ActivityPicker } from '../company/ActivityPicker'
import { ACTIVITIES, type Activity } from '../company/activity'
import { Input } from '../../shared/ui/Input'
import { Spinner } from '../../shared/ui/Spinner'

/** Кому открыта самостоятельная регистрация (решает платформа); ответ публичный. */
export const useSignupOpen = () => useQuery({ queryKey: ['signup', 'open'], queryFn: ({ signal }) => api.get<{ open: boolean; activities?: Activity[] }>('/auth/signup/', undefined, { auth: false, signal }), staleTime: 60_000 })

function errorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'network_error') return 'errors.network'
    if (error.status === 429) return 'register.limited'
    if (error.status === 403) return 'register.closed'
    if (error.status >= 500) return 'errors.server'
  }
  return 'errors.unknown'
}

/** Регистрация: сначала «чем вы занимаетесь», затем поля этого типа. Одиночка сразу входит в приложение
    водителя; компания ждёт подтверждения платформы (если оно включено). */
export function RegisterPage() {
  const { t } = useTranslation()
  const { login } = useAuth()
  const { status } = useSession()
  const navigate = useNavigate()
  const branding = useBranding()
  const open = useSignupOpen()
  const [form, setForm] = useState({ full_name: '', phone: '', password: '', company_name: '', bin: '', plate: '', trailer_plate: '' })
  const [picked, setPicked] = useState<Activity | ''>('')
  const [sent, setSent] = useState(false)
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
  const types = ACTIVITIES.filter((a) => (open.data?.activities ?? ['solo']).includes(a))
  const activity: Activity | '' = picked || (types.length === 1 && types[0] ? types[0] : '')
  const solo = activity === 'solo'
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault()
    setBusy(true)
    setFormError(null)
    setFieldErrors({})
    try {
      const body = solo
        ? { activity, full_name: form.full_name, phone: form.phone, password: form.password, company_name: form.company_name, plate: form.plate, trailer_plate: form.trailer_plate, consent }
        : { activity, full_name: form.full_name, phone: form.phone, password: form.password, company_name: form.company_name, bin: form.bin.trim(), consent }
      const done = await api.post<{ review?: string }>('/auth/signup/', body, { auth: false })
      if (done.review === 'pending') { setSent(true); return }
      await login(form.phone.trim(), form.password)
      void navigate(solo ? '/driver' : '/', { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.status === 400 && Object.keys(error.fields).length > 0) setFieldErrors(error.fields)
      else setFormError(t(errorKey(error)))
    } finally {
      setBusy(false)
    }
  }
  const ready = form.full_name.trim().length >= 2 && form.phone.trim() !== '' && form.password !== '' && consent && (solo || (form.company_name.trim().length >= 2 && form.bin.trim() !== ''))
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-sm space-y-4 rounded-card border border-line bg-surface p-7 shadow-pop">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="inline-flex size-9 items-center justify-center rounded-md bg-brand-600 text-sm font-bold text-brand-fg">{branding.app_name.charAt(0).toUpperCase()}</span>
          <h1 className="text-lg font-semibold">{branding.app_name}</h1>
        </div>
        {open.isPending ? <Spinner /> : null}
        {open.data && !open.data.open ? <Banner kind="info">{t('register.closed')}</Banner> : null}
        {sent ? (
          <div role="status" className="space-y-1.5">
            <h2 className="text-base font-semibold">{t('register.sentTitle')}</h2>
            <p className="text-sm text-muted">{t('register.sentText')}</p>
          </div>
        ) : null}
        {open.data?.open && !sent ? (
          <form className="space-y-3" noValidate onSubmit={(e) => void submit(e)}>
            {types.length > 1 ? <ActivityPicker legend={t('register.who')} options={types} value={activity} onChange={(v) => { setPicked(v); setFieldErrors({}); setFormError(null) }} /> : null}
            {activity ? (
              <>
                {solo ? <p className="text-sm text-muted">{t('register.intro')}</p> : null}
                {formError ? <Banner kind="error">{formError}</Banner> : null}
                <Input label={t('register.fullName')} name="full_name" autoComplete="name" required value={form.full_name} error={fieldErrors.full_name?.join(' ')} onChange={set('full_name')} />
                <Input label={t('register.phone')} name="phone" type="tel" autoComplete="tel" required value={form.phone} error={fieldErrors.phone?.join(' ')} onChange={set('phone')} />
                <Input label={t('register.password')} name="password" type="password" autoComplete="new-password" required value={form.password} error={fieldErrors.password?.join(' ')} onChange={set('password')} />
                {solo ? null : (
                  <>
                    <Input label={t('register.companyName')} name="company_name" autoComplete="organization" required value={form.company_name} error={fieldErrors.company_name?.join(' ')} onChange={set('company_name')} />
                    <Input label={t('register.bin')} name="bin" inputMode="numeric" maxLength={12} required value={form.bin} error={fieldErrors.bin?.join(' ')} onChange={set('bin')} />
                  </>
                )}
                {solo ? <Input label={t('register.company')} name="company_name" value={form.company_name} error={fieldErrors.company_name?.join(' ')} onChange={set('company_name')} /> : null}
                {solo ? <div className="grid grid-cols-2 gap-2">
                  <Input label={t('register.plate')} name="plate" value={form.plate} error={fieldErrors.plate?.join(' ')} onChange={set('plate')} />
                  <Input label={t('register.trailer')} name="trailer_plate" value={form.trailer_plate} onChange={set('trailer_plate')} />
                </div> : null}
                <Checkbox label={t('register.consent')} checked={consent} onChange={(e) => { setConsent(e.target.checked) }} />
                {fieldErrors.consent ? <p className="text-xs text-red-700">{fieldErrors.consent.join(' ')}</p> : null}
                <Button type="submit" variant="primary" className="w-full" disabled={busy || !ready}>{busy ? t('common.loading') : t(solo ? 'register.submit' : 'register.apply')}</Button>
              </>
            ) : null}
          </form>
        ) : null}
        <p className="text-center text-sm"><Link className="text-brand-700 underline" to="/login">{t(sent ? 'register.toLogin' : 'register.haveAccount')}</Link></p>
      </div>
    </div>
  )
}
