import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSession } from '../../shared/auth/useSession'
import { searchCarriers } from '../carriers/api'
import { searchClients } from '../clients/api'
import { IssueDocumentButton } from '../documents/IssueDocumentButton'
import { useHandbookValues } from '../../shared/handbooks/useHandbook'
import { Card, CardBody, CardHeader } from '../../shared/ui/Card'
import { Combobox, type ComboOption } from '../../shared/ui/Combobox'
import { DateInput } from '../../shared/ui/DateInput'
import { SegmentedControl } from '../../shared/ui/SegmentedControl'
import { Select } from '../../shared/ui/Select'

type PartyKind = 'client' | 'carrier'

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Период по умолчанию: с первого числа текущего месяца по сегодня. */
function defaultPeriod(): { from: string; to: string } {
  const now = new Date()
  return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) }
}

/**
 * «Акт сверки» для контрагента: клиент или перевозчик, период, валюта (авто, если счета в одной валюте).
 * Кнопка выдаёт документ вида reconcile_act через общую систему документов: номер, снимок, скачивание PDF.
 */
export function ReconcileActPanel() {
  const { t } = useTranslation()
  const { hasModule } = useSession()
  const [kind, setKind] = useState<PartyKind>('client')
  const [party, setParty] = useState<ComboOption | null>(null)
  const [period, setPeriod] = useState(defaultPeriod)
  const [currency, setCurrency] = useState('')
  const currencies = useHandbookValues('currency', { activeOnly: true })
  const ready = party !== null && period.from !== '' && period.to !== '' && period.from <= period.to

  return (
    <Card>
      <CardHeader title={t('finance.reconcile.act.title')} hint={t('finance.reconcile.act.hint')} />
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          {hasModule('forwarding') ? <SegmentedControl
            label={t('finance.reconcile.act.partyKind')}
            value={kind}
            options={[
              { value: 'client', label: t('finance.reconcile.act.client') },
              { value: 'carrier', label: t('finance.reconcile.act.carrier') },
            ]}
            onChange={(v) => { setKind(v === 'carrier' ? 'carrier' : 'client'); setParty(null) }}
          /> : null}
          <div className="w-72 max-w-full">
            <Combobox
              label={t('finance.reconcile.act.party')}
              queryKey={['finance', 'act-party', kind]}
              fetchOptions={kind === 'client' ? searchClients : searchCarriers}
              value={party}
              onChange={setParty}
            />
          </div>
          <DateInput label={t('finance.reconcile.act.from')} value={period.from} onChange={(v) => { setPeriod((p) => ({ ...p, from: v })) }} />
          <DateInput
            label={t('finance.reconcile.act.to')}
            value={period.to}
            error={period.from && period.to && period.from > period.to ? t('finance.reconcile.act.periodError') : undefined}
            onChange={(v) => { setPeriod((p) => ({ ...p, to: v })) }}
          />
          {currencies.allowed ? (
            <Select
              label={t('finance.reconcile.act.currency')}
              value={currency}
              placeholder={t('finance.reconcile.act.currencyAuto')}
              options={currencies.values.map((v) => ({ value: v.code, label: v.code }))}
              onChange={setCurrency}
            />
          ) : null}
          <IssueDocumentButton
            kind="reconcile_act"
            variant="primary"
            label={t('finance.reconcile.act.issue')}
            disabled={!ready}
            source={{
              subject_type: kind === 'client' ? 'forwarding.client' : 'forwarding.carrier',
              subject_id: party?.id,
              params: { date_from: period.from, date_to: period.to, ...(currency ? { currency } : {}) },
            }}
          />
        </div>
      </CardBody>
    </Card>
  )
}
