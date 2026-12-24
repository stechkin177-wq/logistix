import { useEffect, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { holdLightTheme } from '../../shared/branding/applyBranding'
import { useBranding } from '../../shared/branding/useBranding'
import { LanguageSwitch } from '../../shared/ui/LanguageSwitch'

/** Линия маршрута на синем фоне: рисунок входа (декоративный). */
function RouteArt() {
  const id = useId()
  return (
    <svg aria-hidden="true" viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice" className="absolute max-md:right-0 max-md:top-14 max-md:h-28 max-md:w-21 md:inset-0 md:size-full">
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#fff" stopOpacity=".15" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
      </defs>
      <g className="max-md:hidden" stroke="#fff" strokeOpacity=".09" strokeWidth="1.5" fill="none">
        <path d="M-20 160 C140 120 210 260 380 210 S620 90 660 120" />
        <path d="M-20 420 C120 470 260 380 340 450 S560 560 660 500" />
        <path d="M90 -20 C130 160 40 300 130 470 S90 720 160 840" />
        <path d="M430 -20 C380 180 500 300 440 480 S520 720 480 840" />
        <path d="M-20 650 C180 600 300 700 660 640" />
      </g>
      <path d="M90 560 C150 500 120 450 230 410 S390 390 410 290 S470 160 540 110" stroke={`url(#${id})`} strokeWidth="5" fill="none" strokeLinecap="round" />
      <g fill="#fff">
        <circle cx="90" cy="560" r="7" opacity=".6" />
        <circle cx="230" cy="410" r="8" />
        <circle cx="540" cy="110" r="11" />
        <circle cx="540" cy="110" r="24" opacity=".18" />
      </g>
    </svg>
  )
}

/** Входная группа (вход, регистрация, условия): слева или сверху синяя панель с маршрутом, рядом форма.
    `compact` - на телефоне без панели, только форма (шаги анкеты). */
export function EntryLayout({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  const { t } = useTranslation()
  const branding = useBranding()
  // на телефоне вход всегда светлый, даже при тёмной системной теме; после входа действует тема компании
  useEffect(() => {
    if (typeof window.matchMedia !== 'function' || !window.matchMedia('(max-width: 767px)').matches) return
    return holdLightTheme()
  }, [])
  return (
    <div className="flex min-h-dvh flex-col bg-surface text-ink md:flex-row">
      <aside
        className={`relative isolate shrink-0 overflow-hidden bg-brand-900 bg-cover bg-center px-6 pt-[calc(1.5rem+env(safe-area-inset-top))] text-white md:flex md:w-[52%] md:flex-col md:p-12 ${compact ? 'max-md:hidden' : 'max-md:h-46.5'}`}
        style={{ backgroundImage: branding.background_url
          ? `linear-gradient(rgb(0 0 0 / .35), rgb(0 0 0 / .55)), url("${branding.background_url}")`
          : 'radial-gradient(120% 90% at 85% 0%, var(--color-brand-500), var(--color-brand-700) 45%, var(--color-brand-900))' }}
      >
        {branding.background_url ? null : <RouteArt />}
        <div className="relative flex items-center gap-3">
          {branding.logo_url
            ? <img src={branding.logo_url} alt="" className="size-10 rounded-xl bg-white object-contain p-1" />
            : <span aria-hidden="true" className="inline-flex size-10 items-center justify-center rounded-xl bg-white text-lg font-bold text-brand-700">{branding.app_name.charAt(0).toUpperCase()}</span>}
          <span className="text-lg font-semibold">{branding.app_name}</span>
        </div>
        <div className="relative max-md:mt-3.5 md:mt-auto">
          <p className="max-w-lg text-xl/7 font-bold tracking-tight text-balance md:text-4xl/12">{t('auth.slogan')}</p>
          <p className="mt-3 text-white/75 max-md:hidden">{t('auth.sloganFor')}</p>
        </div>
      </aside>
      <main className={`relative flex grow flex-col bg-surface px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:justify-center md:px-10 ${compact ? 'pt-[calc(1rem+env(safe-area-inset-top))]' : 'max-md:-mt-7 max-md:rounded-t-[1.75rem] pt-7'}`}>
        <LanguageSwitch className={`${compact ? 'max-md:self-end' : 'max-md:absolute! max-md:-top-34.5 max-md:right-3 max-md:[&_*]:text-white!'} md:absolute! md:right-6 md:top-6`} />
        <div className="mx-auto w-full max-w-sm space-y-6 md:py-16">{children}</div>
      </main>
    </div>
  )
}

/** Заголовок шага с пояснением. */
export function EntryTitle({ title, text }: { title: string; text?: ReactNode }) {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{title}</h1>
      {text ? <p className="mt-2 text-sm text-muted">{text}</p> : null}
    </div>
  )
}
