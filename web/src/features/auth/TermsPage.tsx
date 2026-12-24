import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../../shared/api/client'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Spinner } from '../../shared/ui/Spinner'

/** /terms: условия и обработка персональных данных; текст задаёт владелец платформы. */
export function TermsPage() {
  const { t } = useTranslation()
  const terms = useQuery({ queryKey: ['terms'], queryFn: ({ signal }) => api.get<{ text: string }>('/auth/terms/', undefined, { auth: false, signal }) })
  return (
    <main className="min-h-dvh bg-surface px-6 py-10 text-ink">
      <div className="mx-auto max-w-2xl space-y-5">
        <h1 className="text-2xl font-bold tracking-tight">{t('register.termsTitle')}</h1>
        {terms.isPending ? <Spinner /> : null}
        {terms.isError ? <Banner kind="error">{errorMessage(terms.error, t)}</Banner> : null}
        {terms.data ? <p className="whitespace-pre-line text-sm/6 break-words">{terms.data.text || t('register.termsEmpty')}</p> : null}
      </div>
    </main>
  )
}
