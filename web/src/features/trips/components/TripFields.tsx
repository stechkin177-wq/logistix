import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { useUsers, userLabel } from '../../../shared/users/useUsers'
import { SegmentedControl } from '../../../shared/ui/SegmentedControl'
import { useHaul } from '../../company/haul'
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
import { Toggle } from '../../../shared/ui/Toggle'
import { LABEL_CLASS } from '../../../shared/ui/fieldStyles'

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
  /** Везём сами (своя машина), иначе рейс наёмный. */
  own_transport: boolean
  /** id контакта перевозчика ('' - не выбран). */
  carrier_contact: string
  transport_type: string
  load_method: string
  unload_method: string
  vat_rate: string
  note: string
  forwarder: string
  /** Метки нового рейса: ставятся отдельным запросом после создания. */
  labels: number[]
}

export const emptyTripExtra = (own = false) => ({
  driver_phone: '', trailer_plate: '', own_transport: own, carrier_contact: '', transport_type: '', load_method: '',
  unload_method: '', vat_rate: '', note: '', forwarder: '', labels: [] as number[],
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
  note: trip.note ?? '',
  forwarder: idText(trip.forwarder),
  labels: [] as number[],
})

const idOrNull = (v: string) => (v ? Number(v) : null)

/** Тело дополнительных полей рейса (создание и правка). */
export const tripExtraPayload = (f: TripFormState) => ({
  driver_phone: f.driver_phone.trim(),
  trailer_plate: f.trailer_plate.trim(),
  // «везём сами» - когда своя машина или водитель уже назначены: пустой рейс ещё ждёт исполнителя
  own_transport: f.own_transport && Boolean(f.vehicle ?? f.driver ?? (f.vehicle_plate.trim() || f.driver_name.trim())),
  carrier_contact: f.carrier ? idOrNull(f.carrier_contact) : null,
  transport_type: idOrNull(f.transport_type),
  load_method: idOrNull(f.load_method),
  unload_method: idOrNull(f.unload_method),
  vat_rate: idOrNull(f.vat_rate),
  note: f.note,
  forwarder: idOrNull(f.forwarder),
})

const MONEY_RE = /^\d{1,12}(\.\d{1,2})?$/

export function validateTrip(form: TripFormState, t: (key: string) => string): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!MONEY_RE.test(form.carrier_price.trim())) errors.carrier_price = t('errors.invalidNumber')
  return errors
}

/** Что очистить при переходе на другой вид рейса: у своей машины нет перевозчика, у наёмной - нашей техники. */
const HIRED_KEYS = ['carrier', 'contract', 'carrier_contact', 'carrier_price', 'vat_rate'] as const
const OWN_KEYS = ['vehicle', 'trailer', 'driver'] as const
const BLANK = { carrier: null, contract: '', carrier_contact: '', carrier_price: '0', vat_rate: '', vehicle: null, trailer: null, driver: null } as const

/**
 * Поля, общие для создания и правки рейса. Состав зависит от того, кто везёт: своя машина - техника и
 * водитель; наёмная - перевозчик, его договор и цена. Выбор вида показан только там, где бывает и то и другое.
 */
export function TripFields({ form, errors, currencies, disabled, withContract = false, withLabels = false, withoutPrice = false, onChange }: {
  form: TripFormState
  errors: Record<string, string>
  currencies: HandbookValue[]
  disabled?: boolean
  /** Показывать выбор договора перевозчика (только в карточке рейса: при создании рейса договор не принимается). */
  withContract?: boolean
  /** Выбор меток (только при создании рейса; у существующего метки - на карточке). */
  withLabels?: boolean
  /** Цену перевозчика этой роли не показываем (сервер её не отдал). */
  withoutPrice?: boolean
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
  const { onlyOwn, activity } = useHaul()
  const own = form.own_transport
  // выбор вида: смешанной компании всегда, остальным - если рейс не их обычного вида (прежние данные)
  const canSwitch = activity === 'forwarder' ? own : onlyOwn ? !own : true
  const [switchable] = useState(canSwitch)
  // спрятанные поля возвращаются, если передумали до сохранения
  const stash = useRef<Partial<TripFormState>>({})
  const setHaul = (value: string) => {
    const next = value === 'own'
    if (next === own) return
    const put = <K extends keyof TripFormState>(key: K, v: TripFormState[K]) => { onChange(key, v) }
    const restored = stash.current
    stash.current = Object.fromEntries((next ? HIRED_KEYS : OWN_KEYS).map((k) => [k, form[k]]))
    for (const k of next ? HIRED_KEYS : OWN_KEYS) put(k, BLANK[k])
    for (const k of next ? OWN_KEYS : HIRED_KEYS) if (restored[k] !== undefined) put(k, restored[k] as never)
    put('own_transport', next)
  }
  // у своей машины цены перевозчика нет; введённая раньше сумма остаётся видна, чтобы не пропасть молча
  const [hadPrice] = useState(Number(form.carrier_price) > 0)
  const showPrice = !withoutPrice && (!own || (hadPrice && Number(form.carrier_price || '1') > 0))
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
      {switchable ? (
        <div className="sm:col-span-2">
          <SegmentedControl label={t('trips.haul.label')} value={own ? 'own' : 'hired'} disabled={disabled} options={[{ value: 'own', label: t('trips.haul.own') }, { value: 'hired', label: t('trips.haul.hired') }]} onChange={setHaul} />
        </div>
      ) : null}
      {own ? null : (
        <>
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
        </>
      )}
      {fleet && (own || form.vehicle !== null || form.trailer !== null) ? (
        <>
          <Combobox label={t('trips.vehicle')} queryKey={['vehicles', 'search-trip']} fetchOptions={(q, signal) => searchVehicles(q, signal)} value={form.vehicle} disabled={disabled} error={errors.vehicle} onChange={(o) => { onChange('vehicle', o) }} />
          <Combobox label={t('trips.trailer')} queryKey={['vehicles', 'search-trailer']} fetchOptions={(q, signal) => searchVehicles(q, signal, 'trailer')} value={form.trailer} disabled={disabled} error={errors.trailer} onChange={(o) => { onChange('trailer', o) }} />
        </>
      ) : null}
      {/* выбранная техника/водитель заполняют текст на сервере: свободное поле тогда не нужно */}
      {form.vehicle === null ? (
        <TextField label={t('trips.vehiclePlate')} value={form.vehicle_plate} disabled={disabled} error={errors.vehicle_plate} maxLength={32} onChange={(e) => { onChange('vehicle_plate', e.target.value) }} />
      ) : null}
      {drivers && (own || form.driver !== null) ? (
        <Combobox label={t('trips.driver')} queryKey={['drivers', 'search-trip']} fetchOptions={searchDrivers} value={form.driver} disabled={disabled} error={errors.driver} onChange={(o) => { onChange('driver', o) }} />
      ) : null}
      {form.driver === null ? (
        <TextField label={t('trips.driverName')} value={form.driver_name} disabled={disabled} error={errors.driver_name} maxLength={255} onChange={(e) => { onChange('driver_name', e.target.value) }} />
      ) : null}
      {showPrice ? (
        <>
          <TextField label={own ? t('trips.ownPrice') : t('trips.carrierPrice')} inputMode="decimal" value={form.carrier_price} disabled={disabled} error={errors.carrier_price} onChange={(e) => { onChange('carrier_price', e.target.value) }} />
          <Select
            label={t('trips.currency')}
            value={form.currency}
            disabled={disabled}
            error={errors.currency}
            placeholder={currencies.length === 0 ? t('common.none') : undefined}
            options={currencies.map((c) => ({ value: String(c.id), label: c.code ? `${c.code} - ${c.name}` : c.name }))}
            onChange={(v) => { onChange('currency', v) }}
          />
        </>
      ) : null}
      {own ? null : (
          <Select label={t('trips.carrierContact')} value={form.carrier_contact} disabled={disabled || carrierId === null} placeholder={t('common.none')} options={contacts.map((c) => ({ value: String(c.id), label: c.name }))} error={errors.carrier_contact} onChange={(v) => { onChange('carrier_contact', v) }} />
      )}
      <TextField label={t('trips.driverPhone')} value={form.driver_phone} disabled={disabled} error={errors.driver_phone} maxLength={64} onChange={(e) => { onChange('driver_phone', e.target.value) }} />
      {form.trailer === null ? <TextField label={t('trips.trailerPlate')} value={form.trailer_plate} disabled={disabled} error={errors.trailer_plate} maxLength={32} onChange={(e) => { onChange('trailer_plate', e.target.value) }} /> : null}
      {transportTypes.allowed ? <Select label={t('trips.transportType')} value={form.transport_type} disabled={disabled} placeholder={t('common.none')} options={options(transportTypes.all, form.transport_type)} error={errors.transport_type} onChange={(v) => { onChange('transport_type', v) }} /> : null}
      {methods.allowed ? (
        <>
          <Select label={t('trips.loadMethod')} value={form.load_method} disabled={disabled} placeholder={t('common.none')} options={options(methods.all, form.load_method)} error={errors.load_method} onChange={(v) => { onChange('load_method', v) }} />
          <Select label={t('trips.unloadMethod')} value={form.unload_method} disabled={disabled} placeholder={t('common.none')} options={options(unloadMethods.all, form.unload_method)} error={errors.unload_method} onChange={(v) => { onChange('unload_method', v) }} />
        </>
      ) : null}
      {vat.allowed && (showPrice || form.vat_rate) ? <Select label={t('trips.vatRate')} value={form.vat_rate} disabled={disabled} placeholder={t('common.none')} options={options(vat.all, form.vat_rate)} error={errors.vat_rate} onChange={(v) => { onChange('vat_rate', v) }} /> : null}
      {users.allowed && (!onlyOwn || form.forwarder) ? <Select label={t('trips.forwarder')} value={form.forwarder} disabled={disabled} placeholder={t('common.notAssigned')} options={users.users.filter((u) => u.is_active || String(u.user_id) === form.forwarder).map((u) => ({ value: String(u.user_id), label: userLabel(u) }))} error={errors.forwarder} onChange={(v) => { onChange('forwarder', v) }} /> : null}
      <TextArea fieldClassName="sm:col-span-2" label={t('trips.note')} value={form.note} disabled={disabled} error={errors.note} onChange={(e) => { onChange('note', e.target.value) }} />
      {withLabels && labels.data && labels.data.length > 0 ? (
        <fieldset className="sm:col-span-2">
          <legend className={`mb-1 ${LABEL_CLASS}`}>{t('orders.labels')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {labels.data.map((l) => (
              <Toggle key={l.id} label={<LabelChip label={l} />} checked={form.labels.includes(l.id)} onChange={(e) => { onChange('labels', e.target.checked ? [...form.labels, l.id] : form.labels.filter((id) => id !== l.id)) }} />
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
