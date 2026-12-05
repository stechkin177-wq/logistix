import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { useUsers, userLabel } from '../../../shared/users/useUsers'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { TextArea } from '../../../shared/ui/TextField'
import { getParty } from '../../parties/api'
import { useLabels } from '../../labels/hooks'
import { LabelChip } from '../../labels/LabelChip'
import type { Trip } from '../types'
import type { HandbookValue } from '../../../shared/api/types'
import { Combobox, type ComboOption } from '../../../shared/ui/Combobox'
import { Select } from '../../../shared/ui/Select'
import { TextField } from '../../../shared/ui/TextField'
import { useSession } from '../../../shared/auth/useSession'
import { ContractSelect } from '../../contracts/ContractSelect'
import { searchActiveCarriers, searchDrivers, searchVehicles } from '../api'

export interface TripFormState {
  carrier: ComboOption | null
  vehicle: ComboOption | null
  trailer: ComboOption | null
  driver: ComboOption | null
  vehicle_plate: string
  driver_name: string
  carrier_price: string
  currency: string
  /** id договора перевозчика из реестра ('' - не выбран). */
  contract: string
  driver_phone: string
  trailer_plate: string
  own_transport: boolean
  /** id контакта перевозчика ('' - не выбран). */
  carrier_contact: string
  transport_type: string
  load_method: string
  unload_method: string
  vat_rate: string
  carrier_ref: string
  note: string
  forwarder: string
  /** Метки нового рейса: ставятся отдельным запросом после создания. */
  labels: number[]
}

export const emptyTripExtra = () => ({
  driver_phone: '', trailer_plate: '', own_transport: false, carrier_contact: '', transport_type: '', load_method: '',
  unload_method: '', vat_rate: '', carrier_ref: '', note: '', forwarder: '', labels: [] as number[],
})

const idText = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))

/** Дополнительные поля рейса из ответа API. */
export const tripExtraFromApi = (trip: Trip) => ({
  driver_phone: trip.driver_phone ?? '',
  trailer_plate: trip.trailer_plate ?? '',
  own_transport: trip.own_transport ?? false,
  carrier_contact: idText(trip.carrier_contact),
  transport_type: idText(trip.transport_type),
  load_method: idText(trip.load_method),
  unload_method: idText(trip.unload_method),
  vat_rate: idText(trip.vat_rate),
  carrier_ref: trip.carrier_ref ?? '',
  note: trip.note ?? '',
  forwarder: idText(trip.forwarder),
  labels: [] as number[],
})

const idOrNull = (v: string) => (v ? Number(v) : null)

/** Тело дополнительных полей рейса (создание и правка). */
export const tripExtraPayload = (f: TripFormState) => ({
  driver_phone: f.driver_phone.trim(),
  trailer_plate: f.trailer_plate.trim(),
  own_transport: f.own_transport,
  carrier_contact: f.carrier ? idOrNull(f.carrier_contact) : null,
  transport_type: idOrNull(f.transport_type),
  load_method: idOrNull(f.load_method),
  unload_method: idOrNull(f.unload_method),
  vat_rate: idOrNull(f.vat_rate),
  carrier_ref: f.carrier_ref.trim(),
  note: f.note,
  forwarder: idOrNull(f.forwarder),
})

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/

export function validateTrip(form: TripFormState, t: (key: string) => string): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!MONEY_RE.test(form.carrier_price.trim())) errors.carrier_price = t('errors.invalidNumber')
  return errors
}

/** Поля, общие для создания и правки рейса (перевозчик, машина, водитель, цена, валюта). */
export function TripFields({ form, errors, currencies, disabled, withContract = false, withLabels = false, onChange }: {
  form: TripFormState
  errors: Record<string, string>
  currencies: HandbookValue[]
  disabled?: boolean
  /** Показывать выбор договора перевозчика (только в карточке рейса: при создании рейса договор не принимается). */
  withContract?: boolean
  /** Выбор меток (только при создании рейса; у существующего метки - на карточке). */
  withLabels?: boolean
  onChange: <K extends keyof TripFormState>(key: K, value: TripFormState[K]) => void
}) {
  const { t } = useTranslation()
  const { hasModule, hasPermission } = useSession()
  // справочники техники и водителей - если модули включены и есть право просмотра; иначе только текст
  const fleet = hasModule('fleet') && hasPermission('fleet.view')
  const drivers = hasModule('drivers') && hasPermission('drivers.view')
  const transportTypes = useHandbookValues('transport_type')
  const methods = useHandbookValues('loading_method')
  const unloadMethods = useHandbookValues('unloading_method')
  const vat = useHandbookValues('vat_rate')
  const users = useUsers()
  const labels = useLabels(withLabels)
  const carrierId = form.carrier?.id ?? null
  const carrierDetail = useQuery({
    queryKey: ['carriers', 'detail', carrierId],
    queryFn: ({ signal }) => getParty('carriers', carrierId ?? 0, signal),
    enabled: carrierId !== null,
    staleTime: 60_000,
  })
  const contacts = carrierDetail.data?.contacts ?? []
  const options = (all: HandbookValue[], current: string) => selectableValues(all, current ? Number(current) : null).map((v) => ({ value: String(v.id), label: v.name }))
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Combobox
        label={t('trips.carrier')}
        queryKey={['carriers', 'search-active']}
        fetchOptions={searchActiveCarriers}
        value={form.carrier}
        disabled={disabled}
        error={errors.carrier}
        fieldClassName="sm:col-span-2"
        onChange={(option) => { onChange('carrier', option); onChange('contract', '') }}
      />
      <ContractSelect
        owner={withContract && form.carrier ? { kind: 'carrier', id: form.carrier.id } : null}
        value={form.contract}
        disabled={disabled}
        error={errors.contract}
        fieldClassName="sm:col-span-2"
        onChange={(v) => { onChange('contract', v) }}
      />
      {fleet ? (
        <>
          <Combobox label={t('trips.vehicle')} queryKey={['vehicles', 'search-trip']} fetchOptions={(q, signal) => searchVehicles(q, signal)} value={form.vehicle} disabled={disabled} error={errors.vehicle} onChange={(o) => { onChange('vehicle', o) }} />
          <Combobox label={t('trips.trailer')} queryKey={['vehicles', 'search-trailer']} fetchOptions={(q, signal) => searchVehicles(q, signal, 'trailer')} value={form.trailer} disabled={disabled} error={errors.trailer} onChange={(o) => { onChange('trailer', o) }} />
        </>
      ) : null}
      {/* выбранная техника/водитель заполняют текст на сервере: свободное поле тогда не нужно */}
      {form.vehicle === null ? (
        <TextField label={t('trips.vehiclePlate')} value={form.vehicle_plate} disabled={disabled} error={errors.vehicle_plate} maxLength={32} onChange={(e) => { onChange('vehicle_plate', e.target.value) }} />
      ) : null}
      {drivers ? (
        <Combobox label={t('trips.driver')} queryKey={['drivers', 'search-trip']} fetchOptions={searchDrivers} value={form.driver} disabled={disabled} error={errors.driver} onChange={(o) => { onChange('driver', o) }} />
      ) : null}
      {form.driver === null ? (
        <TextField label={t('trips.driverName')} value={form.driver_name} disabled={disabled} error={errors.driver_name} maxLength={255} onChange={(e) => { onChange('driver_name', e.target.value) }} />
      ) : null}
      <TextField label={t('trips.carrierPrice')} inputMode="decimal" value={form.carrier_price} disabled={disabled} error={errors.carrier_price} onChange={(e) => { onChange('carrier_price', e.target.value) }} />
      <Select
        label={t('trips.currency')}
        value={form.currency}
        disabled={disabled}
        error={errors.currency}
        placeholder={currencies.length === 0 ? t('common.none') : undefined}
        options={currencies.map((c) => ({ value: String(c.id), label: c.code ? `${c.code} - ${c.name}` : c.name }))}
        onChange={(v) => { onChange('currency', v) }}
      />
      <Checkbox label={t('trips.ownTransport')} checked={form.own_transport} disabled={disabled} onChange={(e) => { onChange('own_transport', e.target.checked) }} />
      <Select label={t('trips.carrierContact')} value={form.carrier_contact} disabled={disabled || carrierId === null} placeholder={t('common.none')} options={contacts.map((c) => ({ value: String(c.id), label: c.name }))} error={errors.carrier_contact} onChange={(v) => { onChange('carrier_contact', v) }} />
      <TextField label={t('trips.driverPhone')} value={form.driver_phone} disabled={disabled} error={errors.driver_phone} maxLength={64} onChange={(e) => { onChange('driver_phone', e.target.value) }} />
      <TextField label={t('trips.trailerPlate')} value={form.trailer_plate} disabled={disabled} error={errors.trailer_plate} maxLength={32} onChange={(e) => { onChange('trailer_plate', e.target.value) }} />
      {transportTypes.allowed ? <Select label={t('trips.transportType')} value={form.transport_type} disabled={disabled} placeholder={t('common.none')} options={options(transportTypes.all, form.transport_type)} error={errors.transport_type} onChange={(v) => { onChange('transport_type', v) }} /> : null}
      {methods.allowed ? (
        <>
          <Select label={t('trips.loadMethod')} value={form.load_method} disabled={disabled} placeholder={t('common.none')} options={options(methods.all, form.load_method)} error={errors.load_method} onChange={(v) => { onChange('load_method', v) }} />
          <Select label={t('trips.unloadMethod')} value={form.unload_method} disabled={disabled} placeholder={t('common.none')} options={options(unloadMethods.all, form.unload_method)} error={errors.unload_method} onChange={(v) => { onChange('unload_method', v) }} />
        </>
      ) : null}
      {vat.allowed ? <Select label={t('trips.vatRate')} value={form.vat_rate} disabled={disabled} placeholder={t('common.none')} options={options(vat.all, form.vat_rate)} error={errors.vat_rate} onChange={(v) => { onChange('vat_rate', v) }} /> : null}
      <TextField label={t('trips.carrierRef')} value={form.carrier_ref} disabled={disabled} error={errors.carrier_ref} maxLength={64} onChange={(e) => { onChange('carrier_ref', e.target.value) }} />
      {users.allowed ? <Select label={t('trips.forwarder')} value={form.forwarder} disabled={disabled} placeholder={t('common.none')} options={users.users.filter((u) => u.is_active || String(u.user_id) === form.forwarder).map((u) => ({ value: String(u.user_id), label: userLabel(u) }))} error={errors.forwarder} onChange={(v) => { onChange('forwarder', v) }} /> : null}
      <TextArea fieldClassName="sm:col-span-2" label={t('trips.note')} value={form.note} disabled={disabled} error={errors.note} onChange={(e) => { onChange('note', e.target.value) }} />
      {withLabels && labels.data && labels.data.length > 0 ? (
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-xs font-medium text-muted">{t('orders.labels')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {labels.data.map((l) => (
              <label key={l.id} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={form.labels.includes(l.id)} onChange={(e) => { onChange('labels', e.target.checked ? [...form.labels, l.id] : form.labels.filter((id) => id !== l.id)) }} />
                <LabelChip label={l} />
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  )
}

/** Валюта по умолчанию: KZT, если есть; иначе первая активная. */
export function defaultCurrency(currencies: HandbookValue[]): string {
  const kzt = currencies.find((c) => c.code === 'KZT')
  return String((kzt ?? currencies[0])?.id ?? '')
}
