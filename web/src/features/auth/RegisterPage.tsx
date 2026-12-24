import { useState, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import { useAuth } from '../../shared/auth/useAuth'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { ActivityPicker } from '../company/ActivityPicker'
import { ACTIVITIES, type Activity } from '../company/activity'
import { Input } from '../../shared/ui/Input'
import { ArrowLeft, CircleCheck } from '../../shared/ui/icons'
import { IconButton } from '../../shared/ui/IconButton'
import { isFullPhone, usePhoneMask } from '../../shared/ui/phoneMask'
import { Spinner } from '../../shared/ui/Spinner'
import type { LoginResponse } from '../../shared/api/types'
import { loadEgov, saveEgov, startEgov, type EgovCheck, type EgovState } from './egov'
import { EgovChoice, EgovWait, SignedCard } from './EgovStep'
import { EntryLayout, EntryTitle } from './EntryLayout'
import { CHANNEL_CLASS, CHANNEL_NAME, ChannelIcon, ENTRY_BUTTON, loadAttempt, saveAttempt, type Attempt, type Channel } from './messenger'
import { MessengerWait } from './MessengerWait'
import { useMessengerEntry } from './useMessengerEntry'

/** Кому открыта самостоятельная регистрация (решает платформа); ответ публичный. */
export const useSignupOpen = () => useQuery({ queryKey: ['signup', 'open'], queryFn: ({ signal }) => api.get<{ open: boolean; activities?: Activity[]; channels?: Channel[]; terms?: boolean; egov?: boolean }>('/auth/signup/', undefined, { auth: false, signal }), staleTime: 60_000 })

function errorKey(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'network_error') return 'errors.network'
    if (error.status === 429) return 'register.limited'
    if (error.status === 403) return 'register.closed'
    if (error.code === 'egov_unavailable') return 'register.egovFailed.service'
    if (error.status >= 500) return 'errors.server'
  }
  return 'errors.unknown'
}

const LINK = 'rounded font-semibold text-brand-700 outline-brand-500 hover:underline focus-visible:outline-2 dark:text-brand-300'
const FIELD = 'h-12! rounded-xl!'
const BIG = 'h-12! w-full rounded-xl! text-[0.9375rem]!'

/** Регистрация: сначала номер (мессенджер или заявка без него), затем «чем вы занимаетесь» и анкета.
    Компания и физлицо могут подписаться ЭЦП: данные приходят из сертификата, доступ открывается сразу.
    Подтверждённый номер в анкете не спрашиваем; без мессенджера это заявка, доступ открывает платформа. */
export function RegisterPage() {
  const { t } = useTranslation()
  const { acceptLogin } = useAuth()
  const { status } = useSession()
  const navigate = useNavigate()
  const open = useSignupOpen()
  const [proof, setProof] = useState<Attempt | null>(() => { const saved = loadAttempt(); return saved?.phone ? saved : null })
  const [form, setForm] = useState({ full_name: '', phone: '', password: '', company_name: '', bin: '', plate: '', trailer_plate: '' })
  const phone = usePhoneMask(form.phone, (value) => { setForm({ ...form, phone: value }) })
  // начатая подпись продолжается после перезагрузки
  const [egov, setEgovState] = useState<EgovState | null>(loadEgov)
  const setEgov = (next: EgovState | null) => { saveEgov(next); setEgovState(next) }
  const [manual, setManual] = useState(false)
  const [picked, setPicked] = useState<Activity | ''>(egov?.activity ?? '')
  const [details, setDetails] = useState(egov !== null)
  const [person, setPerson] = useState(false)
  const [byRequest, setByRequest] = useState(egov !== null)
  const messenger = useMessengerEntry({ onNew: setProof, onLogin: () => { void navigate('/', { replace: true }) } })
  const [sent, setSent] = useState<Channel | 'phone' | null>(null)
  const [consent, setConsent] = useState(false)
  const [marketing, setMarketing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  if (status === 'authenticated' && !busy && !messenger.busy) return <Navigate to="/" replace />
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => { setForm({ ...form, [key]: event.target.value }) }
  const types = ACTIVITIES.filter((a) => (open.data?.activities ?? ['solo']).includes(a))
  const activity: Activity | '' = picked || (types.length === 1 && types[0] ? types[0] : '')
  const solo = activity === 'solo'
  const choosing = types.length > 1 && !details
  const signed = solo ? undefined : egov?.signed
  const withEgov = open.data?.egov === true && !solo
  const confirming = withEgov && !choosing && !signed && !manual
  const sign = async () => {
    if (!activity) return
    setBusy(true)
    setFormError(null)
    try {
      setEgov({ activity, attempt: await startEgov() })
    } catch (error) {
      setFormError(t(errorKey(error)))
    } finally {
      setBusy(false)
    }
  }
  const onSigned = (result: Exclude<EgovCheck, { status: 'waiting' }>) => {
    if (result.status === 'signed' && egov) {
      setFieldErrors({})
      setPerson(false)
      setEgov({ ...egov, signed: result })
      return
    }
    setEgov(null)
    setFormError(t(result.status === 'failed' ? `register.egovFailed.${result.reason}` : 'register.egovExpired'))
  }
  const toManual = () => { setEgov(null); setFormError(null); setManual(true) }
  const submit = async (event: SyntheticEvent) => {
    event.preventDefault()
    setBusy(true)
    setFormError(null)
    setFieldErrors({})
    try {
      const body = {
        activity, full_name: form.full_name, password: form.password, consent, marketing,
        ...(proof ? { secret: proof.secret } : { phone: form.phone }),
        ...(solo ? { plate: form.plate, trailer_plate: form.trailer_plate } : { bin: form.bin.trim(), person, ...(signed ? { egov: egov?.attempt.secret } : {}) }),
        company_name: person && !solo ? '' : form.company_name,
      }
      const done = await api.post<{ review?: string } & Partial<LoginResponse>>('/auth/signup/', body, { auth: false })
      saveAttempt(null)
      saveEgov(null)
      if (!done.access) { setSent(proof?.channel ?? 'phone'); return }
      await acceptLogin(done as LoginResponse)
      void navigate(solo ? '/driver' : '/', { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.status === 400 && error.fields.secret) {
        // подтверждение номера устарело: начинаем вход заново
        saveAttempt(null)
        setProof(null)
        setByRequest(false)
        messenger.setError(error.fields.secret.join(' '))
      } else if (error instanceof ApiError && error.status === 400 && error.fields.egov) {
        setEgov(null)
        setFormError(error.fields.egov.join(' '))
      } else if (error instanceof ApiError && error.status === 400 && Object.keys(error.fields).length > 0) {
        setFieldErrors(error.fields)
        // отказ по полю, которого сейчас нет на экране, показываем сверху
        const hidden = ['activity', ...(proof ? ['phone'] : []), ...(person && !solo ? ['company_name'] : []), ...(signed ? ['bin', 'full_name', ...(signed.company_name ? ['company_name'] : [])] : [])]
        const text = hidden.flatMap((key) => error.fields[key] ?? []).join(' ')
        if (text) setFormError(text)
      } else setFormError(t(errorKey(error)))
    } finally {
      setBusy(false)
    }
  }
  const ready = (signed !== undefined || form.full_name.trim().length >= 2) && form.password !== '' && (proof !== null || isFullPhone(form.phone)) && consent && (solo || ((person || Boolean(signed?.company_name) || form.company_name.trim().length >= 2) && (signed !== undefined || form.bin.trim() !== '')))

  if (sent) {
    return (
      <EntryLayout compact>
        <div role="status" className="flex flex-col items-center gap-4 py-16 text-center">
          <span className="inline-flex size-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"><CircleCheck className="size-8" aria-hidden="true" /></span>
          <EntryTitle title={t('register.sentTitle')} text={sent === 'phone' ? t('register.sentText') : t(`register.sent.${sent}`)} />
        </div>
        <Link className="mx-auto block w-fit text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300" to="/login">{t('register.toLogin')}</Link>
      </EntryLayout>
    )
  }
  const channels = open.data?.open ? open.data.channels ?? [] : []
  if (messenger.attempt) return <EntryLayout><MessengerWait attempt={messenger.attempt} {...messenger.wait} /></EntryLayout>
  if (channels.length > 0 && !proof && !byRequest) {
    return (
      <EntryLayout>
        <EntryTitle title={t('register.title')} text={t('register.confirmFirst')} />
        {messenger.error ? <Banner kind="error">{messenger.error}</Banner> : null}
        <div className="space-y-2.5">
          {channels.map((channel) => (
            <button key={channel} type="button" disabled={messenger.busy} onClick={() => void messenger.start(channel)} className={`${ENTRY_BUTTON} ${CHANNEL_CLASS[channel]}`}>
              <ChannelIcon channel={channel} />{t('auth.via', { name: CHANNEL_NAME[channel] })}
            </button>
          ))}
        </div>
        <button type="button" className={`mx-auto block text-sm ${LINK}`} onClick={() => { messenger.setError(null); setByRequest(true) }}>{t('auth.noMessenger')}</button>
        <p className="pt-2 text-center text-sm text-muted">{t('register.haveAccount')} <Link className={LINK} to="/login">{t('auth.submit')}</Link></p>
      </EntryLayout>
    )
  }
  const leave = () => {
    saveAttempt(null)
    if (channels.length > 0) { setProof(null); setByRequest(false) } else void navigate('/login')
  }
  const back = () => {
    setFormError(null)
    if (egov) setEgov(null)
    else if (manual && withEgov) setManual(false)
    else if (details) setDetails(false)
    else leave()
  }
  const steps = withEgov ? 3 : 2
  const step = choosing ? 1 : confirming ? 2 : steps
  return (
    <EntryLayout compact>
      <div className="flex items-center gap-3">
        <IconButton icon={ArrowLeft} label={t('common.back')} onClick={back} />
        {types.length > 1 ? (
          <span aria-hidden="true" className="flex grow gap-2">{Array.from({ length: steps }, (_, i) => <i key={i} className={`h-1 grow rounded-full ${i < step ? 'bg-brand-600' : 'bg-line'}`} />)}</span>
        ) : null}
      </div>
      {open.isPending ? <Spinner /> : null}
      {open.data && !open.data.open ? <Banner kind="info">{t('register.closed')}</Banner> : null}
      {open.data?.open && choosing ? (
        <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (activity) setDetails(true) }}>
          <EntryTitle title={t('register.who')} />
          <ActivityPicker hideLegend legend={t('register.who')} options={types} value={activity} onChange={(v) => { setPicked(v); setFieldErrors({}); setFormError(null) }} />
          <Button type="submit" variant="primary" className={BIG} disabled={!activity}>{t('register.next')}</Button>
        </form>
      ) : null}
      {open.data?.open && confirming ? (
        egov ? <EgovWait attempt={egov.attempt} onResult={onSigned} onManual={toManual} /> : (
          <>
            <EntryTitle title={t('register.egovTitle')} text={t('register.egovText')} />
            {formError ? <Banner kind="error">{formError}</Banner> : null}
            <EgovChoice busy={busy} onStart={() => void sign()} onManual={toManual} />
          </>
        )
      ) : null}
      {open.data?.open && !choosing && !confirming ? (
        <form className="space-y-4" noValidate onSubmit={(e) => void submit(e)}>
          <EntryTitle title={t(signed ? 'register.checkData' : solo || person ? 'register.aboutYou' : 'register.aboutCompany')} text={proof || signed ? undefined : t('register.byRequest')} />
          {formError ? <Banner kind="error">{formError}</Banner> : null}
          {signed ? <SignedCard signed={signed} /> : null}
          {proof ? (
            <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
              <CircleCheck className="size-4.5 shrink-0" aria-hidden="true" /><span className="font-semibold">{proof.phone}</span><span className="ml-auto text-xs">{CHANNEL_NAME[proof.channel]}</span>
            </p>
          ) : null}
          {signed ? null : <Input label={t('register.fullName')} name="full_name" autoComplete="name" required className={FIELD} value={form.full_name} error={fieldErrors.full_name?.join(' ')} onChange={set('full_name')} />}
          {proof ? null : (
              <Input label={t('register.phone')} name="phone" autoComplete="tel" required className={FIELD} {...phone} error={fieldErrors.phone?.join(' ')} />
          )}
          <Input label={t('register.newPassword')} name="password" type="password" autoComplete="new-password" required className={FIELD} value={form.password} error={fieldErrors.password?.join(' ')} onChange={set('password')} />
          {solo ? (
            <>
              <Input label={t('register.company')} name="company_name" className={FIELD} value={form.company_name} error={fieldErrors.company_name?.join(' ')} onChange={set('company_name')} />
              <div className="grid grid-cols-2 gap-2">
                <Input label={t('register.plate')} name="plate" className={FIELD} value={form.plate} error={fieldErrors.plate?.join(' ')} onChange={set('plate')} />
                <Input label={t('register.trailer')} name="trailer_plate" className={FIELD} value={form.trailer_plate} onChange={set('trailer_plate')} />
              </div>
            </>
          ) : signed?.company_name ? null : (
            <>
              {signed?.company ? null : <Checkbox label={t('register.person')} checked={person} onChange={(e) => { setPerson(e.target.checked); setFieldErrors({}) }} />}
              {signed ? null : <Input label={t(person ? 'register.iin' : 'register.bin')} name="bin" inputMode="numeric" maxLength={12} required className={FIELD} value={form.bin} error={fieldErrors.bin?.join(' ')} onChange={set('bin')} />}
              {person ? null : <Input label={t(signed && !signed.company ? 'register.ownName' : 'register.companyName')} name="company_name" autoComplete="organization" required className={FIELD} value={form.company_name} error={fieldErrors.company_name?.join(' ')} onChange={set('company_name')} />}
              {signed && !signed.company ? <button type="button" className={`text-sm ${LINK}`} onClick={() => void sign()}>{t('register.notPerson')}</button> : null}
            </>
          )}
          <div className="space-y-2">
            <Checkbox label={t('register.consent')} checked={consent} onChange={(e) => { setConsent(e.target.checked) }} />
            {open.data.terms ? <Link to="/terms" target="_blank" className="ml-11 block w-fit text-sm text-brand-700 hover:underline dark:text-brand-300">{t('register.readTerms')}</Link> : null}
            {fieldErrors.consent ? <p className="text-xs text-red-700">{fieldErrors.consent.join(' ')}</p> : null}
            <Checkbox label={t('register.marketing')} checked={marketing} onChange={(e) => { setMarketing(e.target.checked) }} />
          </div>
          <Button type="submit" variant="primary" className={BIG} disabled={busy || !ready}>{busy ? t('common.loading') : t(signed ? 'register.start' : solo && proof ? 'register.submit' : 'register.apply')}</Button>
        </form>
      ) : null}
    </EntryLayout>
  )
}
