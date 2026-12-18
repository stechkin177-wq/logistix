import { useQueries } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { errorMessage } from '../../shared/api/errors'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Mail, RotateCcw, Plus } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Pagination } from '../../shared/ui/Pagination'
import { FilterBar, FilterItem } from '../../shared/ui/FilterBar'
import { QuickTabs } from '../../shared/ui/QuickTabs'
import { api } from '../../shared/api/client'
import { Combobox } from '../../shared/ui/Combobox'
import { Select } from '../../shared/ui/Select'
import { useSession } from '../../shared/auth/useSession'
import { searchCarriers } from '../carriers/api'
import { searchClients } from '../clients/api'
import { usePartyOption } from '../orders/hooks'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { ComposeMailDialog } from './ComposeMailDialog'
import { useMailAuthors, useMailMessages, useMailOwnOnly, useMailStatus, useResendMail } from './hooks'
import { MailViewDialog, STATE_TONE } from './MailViewDialog'
import type { MailMessage } from './types'
import { LinkButton } from '../../shared/ui/LinkButton'
import { useCanWrite } from '../../shared/auth/useCanWrite'


/** Письма компании: список, фильтры, повторная отправка; новое письмо. */
export function MailPage() {
  const { t, i18n } = useTranslation()
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [state, setState] = useState('')
  const [author, setAuthor] = useState('')
  const [clientId, setClientId] = useState<number | null>(null)
  const [carrierId, setCarrierId] = useState<number | null>(null)
  const client = usePartyOption('clients', clientId)
  const carrier = usePartyOption('carriers', carrierId)
  const { hasModule } = useSession()
  const ownOnly = useMailOwnOnly()
  const authors = useMailAuthors(!ownOnly)
  const [composing, setComposing] = useState<number | null>(null)
  const [opened, setOpened] = useState<MailMessage | null>(null)
  const list = useMailMessages({ page, q, state, author: author ? Number(author) : undefined, client: clientId ?? undefined, carrier: carrierId ?? undefined })
  const resend = useResendMail()
  // вкладки «Все / Отправленные / Черновики / Не отправлены» с числами (как в макете), те же фильтры кроме статуса
  const tabFilter = { q, author: author || undefined, client: clientId ?? undefined, carrier: carrierId ?? undefined }
  const counts = useQueries({
    queries: (['', 'sent', 'draft', 'failed'] as const).map((st) => ({
      queryKey: ['mail', 'messages', 'count', st, tabFilter],
      queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ count: number }>('/mail/messages/', { ...tabFilter, state: st || undefined, page_size: 1 }, { signal }),
    })),
  }).map((r) => r.data?.count)
  const { configured } = useMailStatus()
  const canSend = useCanWrite('mail.send')
  const fmt = (iso: string) => new Date(iso).toLocaleString(i18n.language === 'kk' ? 'kk-KZ' : 'ru-RU')
  const columns: Column<MailMessage>[] = [
    { key: 'subject', header: t('mail.subject'), cell: (m) => (
      <span>
        <span className="font-medium">{m.subject}</span>
      </span>
    ) },
    { key: 'to', header: t('mail.to'), cell: (m) => m.to.join(', ') },
    { key: 'link', header: t('mail.linked'), cell: (m) => (
      <span className="flex flex-col gap-0.5 text-sm">
        {m.order ? <Link className="name-link" to={`/orders/${String(m.order)}`}>{m.order_number}</Link> : null}
        {m.trip ? <Link className="name-link" to={`/trips/${String(m.trip)}`}>{m.trip_number}</Link> : null}
        {m.client ? <Link className="name-link" to={`/clients/${String(m.client)}`}>{m.client_name}</Link> : null}
        {m.carrier ? <Link className="name-link" to={`/carriers/${String(m.carrier)}`}>{m.carrier_name}</Link> : null}
        {!m.order && !m.trip && !m.client && !m.carrier ? <span className="text-muted">—</span> : null}
      </span>
    ) },
    { key: 'state', header: t('mail.state'), cell: (m) => <Badge tone={STATE_TONE[m.state]}>{t(`mail.states.${m.state}`)}</Badge> },
    { key: 'when', header: t('mail.date'), cell: (m) => fmt(m.sent_at ?? m.created_at) },
    { key: 'by', header: t('mail.author'), cell: (m) => m.created_by_name },
    { key: 'actions', header: '', align: 'right', cell: (m) => m.state === 'sent' ? null : (
      <WriteButton permission="mail.send" variant="ghost" icon={RotateCcw} disabled={resend.isPending} aria-label={t('mail.resendNamed', { subject: m.subject })} onClick={() => { resend.mutate(m.id) }} />
    ) },
  ]
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Mail}
        title={t('nav.mail')}
        subtitle={t('mail.intro')}
        actions={<WriteButton permission="mail.send" variant="primary" icon={Plus} disabled={!configured} title={configured ? undefined : t('mail.notConfigured')} onClick={() => { setComposing(Date.now()) }}>{t('mail.write')}</WriteButton>}
      />
      {!configured ? <Banner kind="warning">{t('mail.notConfigured')}</Banner> : null}
      {counts[0] !== undefined ? (
        <QuickTabs
          label={t('mail.stateTabs')}
          tabs={[
            { key: 'all', label: t('orders.tabAll'), count: counts[0], active: state === '', onClick: () => { setState(''); setPage(1) } },
            { key: 'sent', label: t('mail.statesPlural.sent'), count: counts[1], active: state === 'sent', onClick: () => { setState('sent'); setPage(1) } },
            { key: 'draft', label: t('mail.statesPlural.draft'), count: counts[2], active: state === 'draft', onClick: () => { setState('draft'); setPage(1) } },
            ...((counts[3] ?? 0) > 0 || state === 'failed' ? [{ key: 'failed', label: t('mail.statesPlural.failed'), count: counts[3], warn: true, active: state === 'failed', onClick: () => { setState('failed'); setPage(1) } }] : []),
          ]}
        />
      ) : null}
      {resend.isError ? <Banner kind="error">{errorMessage(resend.error, t)}</Banner> : null}
      <FilterBar search={<FilterItem className="w-auto"> <TextField label={t('mail.search')} hideLabel type="search" placeholder={t('mail.searchPlaceholder')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} /> </FilterItem>}>
        <FilterItem className="w-44">
          <Combobox label={t('mail.filterClient')} placeholder={t('mail.filterClient')} hideLabel queryKey={['clients', 'search']} fetchOptions={searchClients} value={client} onChange={(o) => { setClientId(o?.id ?? null); setPage(1) }} />
        </FilterItem>
        {hasModule('forwarding') ? (
          <FilterItem className="w-44">
            <Combobox label={t('mail.filterCarrier')} placeholder={t('mail.filterCarrier')} hideLabel queryKey={['carriers', 'search']} fetchOptions={searchCarriers} value={carrier} onChange={(o) => { setCarrierId(o?.id ?? null); setPage(1) }} />
          </FilterItem>
        ) : null}
        {!ownOnly ? (
          <FilterItem className="w-44">
            <Select label={t('mail.filterAuthor')} hideLabel value={author} placeholder={t('mail.filterAuthor')} options={(Array.isArray(authors.data) ? authors.data : []).map((a) => ({ value: String(a.id), label: a.name }))} onChange={(v) => { setAuthor(v); setPage(1) }} />
          </FilterItem>
        ) : null}
      </FilterBar>
      <DataTable
        caption={t('nav.mail')}
        onRowClick={setOpened}
        columns={columns}
        rows={list.data?.results}
        rowKey={(m) => m.id}
        loading={list.isPending}
        error={list.isError ? errorMessage(list.error, t) : undefined}
        onRetry={() => { void list.refetch() }}
        empty={
          <EmptyState icon={Mail} title={t('mail.empty')} hint={configured ? t('mail.emptyHint') : t('mail.emptyNotConfiguredHint')}>
            {configured ? (
              canSend ? <Button variant="primary" icon={Plus} onClick={() => { setComposing(Date.now()) }}>{t('mail.write')}</Button> : null
            ) : (
              <LinkButton to="/settings/mail">{t('mail.setupSmtp')}</LinkButton>
            )}
          </EmptyState>
        }
      />
      {list.data ? <Pagination page={page} pageSize={50} count={list.data.count} onPage={setPage} /> : null}
      {opened ? <MailViewDialog message={opened} onClose={() => { setOpened(null) }} /> : null}
      {composing !== null ? <ComposeMailDialog key={composing} onClose={() => { setComposing(null) }} /> : null}
    </div>
  )
}
