import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../shared/forms/useFocusInvalid'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { useHandbookValues } from '../../shared/handbooks/useHandbook'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Landmark, Pencil, Trash2 } from '../../shared/ui/icons'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DataTable, type Column } from '../../shared/ui/DataTable'
import { DateInput } from '../../shared/ui/DateInput'
import { DateTime } from '../../shared/ui/DateTime'
import { Drawer } from '../../shared/ui/Drawer'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FormBanner } from '../../shared/ui/FormBanner'
import { PAGE_SIZES, Pagination } from '../../shared/ui/Pagination'
import { Select } from '../../shared/ui/Select'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useDeleteRate, useNbrkRates, useRates, useSaveRate } from './hooks'
import type { Rate } from './types'
import { Plus } from '../../shared/ui/icons'

const RATE_RE = /^\d{1,12}(\.\d{1,6})?$/
const KNOWN = /^(currency|date|rate|note)$/
const BASE_CURRENCY = 'KZT'

function RateDrawer({ rate, onClose }: { rate: Rate | null; onClose: () => void }) {
  const { t } = useTranslation()
  const currencies = useHandbookValues('currency', { activeOnly: true })
  const options = currencies.values.filter((v) => v.code !== BASE_CURRENCY)
  const [form, setForm] = useState({ currency: rate ? String(rate.currency.id) : '', date: rate?.date ?? '', rate: rate?.rate ?? '', note: rate?.note ?? '' })
  // новый курс из этого окна - «свой»: он ляжет рядом с официальным и будет использоваться в расчётах
  const own = rate ? rate.is_own : true
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const save = useSaveRate()
  const ref = useRef<HTMLFormElement>(null)
  useFocusInvalid(ref, errors)

  const submit = () => {
    const local: Record<string, string> = {}
    if (!form.currency) local.currency = t('errors.requiredField')
    if (!form.date) local.date = t('errors.invalidDate')
    if (!RATE_RE.test(form.rate.trim())) local.rate = t('errors.invalidNumber')
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    save.mutate(
      { id: rate?.id ?? null, body: { currency: Number(form.currency), date: form.date, rate: form.rate.trim(), note: form.note.trim(), ...(rate ? {} : { is_own: true }) } },
      { onSuccess: onClose, onError: (error) => { setErrors(serverErrors(error, t, (p) => KNOWN.test(p))) } },
    )
  }
  const f = errors.fields
  return (
    <Drawer
      open
      title={rate ? t('finance.rates.edit') : t('finance.rates.ownTitle')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton variant="primary" permission={rate ? 'finance.update' : 'finance.create'} disabled={save.isPending} onClick={submit}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form ref={ref} noValidate onSubmit={(e) => { e.preventDefault(); submit() }} className="space-y-3">
        <FormBanner message={errors.banner} />
        {own ? <p className="text-sm text-muted">{t('finance.rates.ownHint')}</p> : null}
        <Select
          label={t('finance.rates.currency')}
          required
          value={form.currency}
          placeholder="—"
          options={options.map((v) => ({ value: String(v.id), label: `${v.code} — ${v.name}` }))}
          error={f.currency}
          onChange={(value) => { setForm((x) => ({ ...x, currency: value })) }}
        />
        <DateInput label={t('finance.rates.date')} required value={form.date} error={f.date} onChange={(value) => { setForm((x) => ({ ...x, date: value })) }} />
        <TextField label={t('finance.rates.perUnit')} required inputMode="decimal" value={form.rate} error={f.rate} hint={t('finance.rates.perUnitHint')} onChange={(e) => { setForm((x) => ({ ...x, rate: e.target.value })) }} />
        <TextField label={t('finance.rates.note')} value={form.note} maxLength={255} error={f.note} placeholder={t('finance.rates.notePlaceholder')} onChange={(e) => { setForm((x) => ({ ...x, note: e.target.value })) }} />
      </form>
    </Drawer>
  )
}

const SCHEMA = { currency: codecs.id(), page: codecs.positiveInt(1), pageSize: codecs.choiceInt(PAGE_SIZES, 50) }

export function RatesTab() {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const rates = useRates({ currency: state.currency, page: state.page, pageSize: state.pageSize })
  const currencies = useHandbookValues('currency', { activeOnly: true })
  const remove = useDeleteRate()
  const nbrk = useNbrkRates()
  const [editor, setEditor] = useState<{ rate: Rate | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<Rate | null>(null)

  const columns: Column<Rate>[] = [
    { key: 'date', header: t('finance.rates.date'), cell: (r) => <DateTime value={r.date} dateOnly /> },
    { key: 'currency', header: t('finance.rates.currency'), cell: (r) => r.currency.code },
    { key: 'rate', header: t('finance.rates.perUnit'), align: 'right', cell: (r) => <span className="tabular-nums">{Number(r.rate).toLocaleString('ru-RU', { maximumFractionDigits: 6 })}</span> },
    { key: 'source', header: t('finance.rates.source'), cell: (r) => <Badge tone={r.is_own ? 'info' : 'neutral'}>{r.is_own ? t('finance.rates.sourceOwn') : t('finance.rates.sourceOfficial')}</Badge> },
    { key: 'note', header: t('finance.rates.note'), cell: (r) => r.note || '—' },
    {
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      cell: (r) => (
        <span className="flex justify-end gap-1.5">
          <WriteButton variant="secondary" className="h-8! gap-1.5! px-2.5! text-xs!" icon={Pencil} permission="finance.update" aria-label={t('finance.rates.editNamed', { name: `${r.currency.code} ${r.date}` })} onClick={() => { setEditor({ rate: r, nonce: Date.now() }) }}>
            {t('common.edit')}
          </WriteButton>
          {hasPermission('finance.delete') ? (
            <WriteButton variant="dangerSoft" className="h-8! gap-1.5! px-2.5! text-xs!" icon={Trash2} permission="finance.delete" aria-label={t('finance.rates.deleteNamed', { name: `${r.currency.code} ${r.date}` })} onClick={() => { setToDelete(r) }}>
              {t('common.delete')}
            </WriteButton>
          ) : null}
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Select
          label={t('finance.rates.currency')}
          hideLabel
          value={state.currency === null ? '' : String(state.currency)}
          placeholder={t('finance.rates.allCurrencies')}
          options={currencies.values.filter((v) => v.code !== BASE_CURRENCY).map((v) => ({ value: String(v.id), label: v.code }))}
          onChange={(value) => { setState({ currency: value ? Number(value) : null }) }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <WriteButton icon={Landmark} permission="finance.create" disabled={nbrk.isPending} onClick={() => { nbrk.mutate() }}>
            {nbrk.isPending ? t('finance.rates.nbrkLoading') : t('finance.rates.nbrk')}
          </WriteButton>
          <WriteButton variant="primary" icon={Plus} permission="finance.create" onClick={() => { setEditor({ rate: null, nonce: Date.now() }) }}>
            {t('finance.rates.own')}
          </WriteButton>
        </div>
      </div>
      <p className="text-sm text-muted">{t('finance.rates.intro')}</p>
      {nbrk.isError ? <Banner kind="error">{errorMessage(nbrk.error, t)}</Banner> : null}
      {nbrk.data ? (
        <Banner kind="info">
          <b>{t('finance.rates.nbrkDone', { date: nbrk.data.date })}</b>{' '}
          {nbrk.data.results.map((r) => `${r.currency.code} ${Number(r.rate).toLocaleString('ru-RU', { maximumFractionDigits: 4 })}`).join(' · ')}
        </Banner>
      ) : null}
      <DataTable
        caption={t('finance.tabs.rates')}
        columns={columns}
        rows={rates.data?.results}
        rowKey={(r) => r.id}
        loading={rates.isPending}
        error={rates.isError ? errorMessage(rates.error, t) : undefined}
        onRetry={() => { void rates.refetch() }}
        empty={<EmptyState title={t('finance.rates.empty')} hint={t('finance.rates.emptyHint')} />}
      />
      <Pagination page={state.page} pageSize={state.pageSize} count={rates.data?.count ?? 0} onPage={(page) => { setState({ page }) }} onPageSize={(pageSize) => { setState({ pageSize }) }} />
      {editor ? <RateDrawer key={editor.nonce} rate={editor.rate} onClose={() => { setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('finance.rates.deleteTitle')}
        message={toDelete ? t('finance.rates.deleteMessage', { currency: toDelete.currency.code, date: toDelete.date }) : ''}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setToDelete(null); remove.reset() }}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
      />
    </div>
  )
}
