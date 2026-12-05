import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { pushToast } from '../../../shared/ui/toast'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { DateInput } from '../../../shared/ui/DateInput'
import { Select } from '../../../shared/ui/Select'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import type { HandbookValue } from '../../../shared/api/types'
import { Button } from '../../../shared/ui/Button'
import { canSimplify, emptyStop, toStops, type ConsignmentForm, type PointForm, type StopForm } from '../orderForm'
import type { StopKind } from '../types'
import { Plus } from '../../../shared/ui/icons'

interface Props {
  value: ConsignmentForm
  onChange: (value: ConsignmentForm) => void
  /** Префикс путей ошибок: "consignments.0." в форме заказа, "" в карточке груза. */
  prefix: string
  errors: Record<string, string>
  disabled?: boolean
  /** Клиент заказа: по нему точку можно сохранить в адреса клиента. */
  clientId?: number | null
}

/** Поля груза (блок «Груз»). */
export function CargoFields({ value, onChange, prefix, errors, disabled }: Props) {
  const { t } = useTranslation()
  const packaging = useHandbookValues('packaging')
  const currencies = useHandbookValues('currency')
  const attributes = useHandbookValues('cargo_attribute')
  const err = (path: string) => errors[`${prefix}${path}`]
  const patch = (change: Partial<ConsignmentForm>) => { onChange({ ...value, ...change }) }
  return (
    <fieldset disabled={disabled}>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <TextField fieldClassName="col-span-2" label={t('orders.cargoName')} required value={value.name} error={err('name')} onChange={(e) => { patch({ name: e.target.value }) }} />
        <TextField label={t('orders.weightKg')} required inputMode="decimal" value={value.weight_kg} error={err('weight_kg')} onChange={(e) => { patch({ weight_kg: e.target.value }) }} />
        <TextField label={t('orders.volumeM3')} required inputMode="decimal" value={value.volume_m3} error={err('volume_m3')} onChange={(e) => { patch({ volume_m3: e.target.value }) }} />
        <TextField label={t('orders.pallets')} inputMode="numeric" value={value.pallets} error={err('pallets')} onChange={(e) => { patch({ pallets: e.target.value }) }} />
        <Select fieldClassName="col-span-2 md:col-span-1" label={t('orders.packaging')} value={value.packaging} placeholder={t('common.none')} options={handbookOptions(packaging.all, value.packaging)} error={err('packaging')} onChange={(v) => { patch({ packaging: v }) }} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-4">
        <TextField label={t('orders.containerNumber')} value={value.container_number} error={err('container_number')} onChange={(e) => { patch({ container_number: e.target.value }) }} />
        <TextField label={t('orders.waybill')} value={value.waybill} error={err('waybill')} onChange={(e) => { patch({ waybill: e.target.value }) }} />
        <TextField label={t('orders.temperature')} value={value.temperature} error={err('temperature')} onChange={(e) => { patch({ temperature: e.target.value }) }} />
        <TextField label={t('orders.insurance')} value={value.insurance} error={err('insurance')} onChange={(e) => { patch({ insurance: e.target.value }) }} />
        <TextField label={t('orders.cargoValue')} inputMode="decimal" value={value.cargo_value} error={err('cargo_value')} onChange={(e) => { patch({ cargo_value: e.target.value }) }} />
        <Select label={t('orders.cargoValueCurrency')} value={value.cargo_value_currency} placeholder={t('common.none')} options={currencies.allowed ? handbookOptions(currencies.all, value.cargo_value_currency).map((o) => ({ ...o, label: currencyLabel(currencies.all, o.value) })) : []} error={err('cargo_value_currency')} onChange={(v) => { patch({ cargo_value_currency: v }) }} />
        {attributes.allowed && attributes.all.length > 0 ? (
          <fieldset className="col-span-2">
            <legend className="mb-1 text-xs font-medium text-muted">{t('orders.cargoAttributes')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {selectableValues(attributes.all, null).map((a) => (
                <Checkbox
                  key={a.id}
                  label={a.name}
                  checked={value.attributes.includes(a.id)}
                  onChange={(event) => { patch({ attributes: event.target.checked ? [...value.attributes, a.id] : value.attributes.filter((id) => id !== a.id) }) }}
                />
              ))}
            </div>
          </fieldset>
        ) : null}
      </div>
    </fieldset>
  )
}

const currencyLabel = (all: HandbookValue[], id: string) => {
  const v = all.find((x) => String(x.id) === id)
  return v ? v.code || v.name : id
}

function handbookOptions(all: HandbookValue[], current: string) {
  return selectableValues(all, current ? Number(current) : null).map((v) => ({ value: String(v.id), label: v.name }))
}

interface PointFieldsProps {
  point: PointForm
  base: string
  err: (path: string) => string | undefined
  patch: (change: Partial<PointForm>) => void
  /** Простой режим: дата, город и адрес; остальное - в раскрываемом «Подробнее». */
  compact?: boolean
  clientId?: number | null
  kind?: 'load' | 'unload'
}

const DETAIL_KEYS = ['window_to', 'country', 'method', 'contact', 'postal_code', 'lat', 'lng', 'note'] as const

/** Поля одной точки маршрута (окно, адрес, способ, контакт, координаты). */
function PointFields({ point, base, err, patch, compact, clientId, kind }: PointFieldsProps) {
  const { t } = useTranslation()
  const countries = useHandbookValues('country')
  const methods = useHandbookValues('loading_method')
  const [open, setOpen] = useState(false)
  // подробности открыты сами, если в них уже есть значения или ошибки проверки
  const showDetails = !compact || open || DETAIL_KEYS.some((k) => point[k] !== '' || err(`${base}${k}`))
  return (
    <div className="@container">
    <div className="grid grid-cols-1 gap-2 @lg:grid-cols-[repeat(2,minmax(0,1fr))]">
      <TextField fieldClassName="@lg:col-span-2" label={t('orders.place')} value={point.place} error={err(`${base}place`)} onChange={(e) => { patch({ place: e.target.value }) }} />
      <DateInput withTime label={t('orders.windowFrom')} required value={point.window_from} error={err(`${base}window_from`)} onChange={(v) => { patch({ window_from: v }) }} />
      <TextField label={t('orders.city')} required value={point.city} error={err(`${base}city`)} onChange={(e) => { patch({ city: e.target.value }) }} />
      <TextField fieldClassName="@lg:col-span-2" label={t('orders.street')} value={point.street} error={err(`${base}street`)} onChange={(e) => { patch({ street: e.target.value }) }} />
      {clientId && kind ? <div className="@lg:col-span-2"><SavedAddressPicker clientId={clientId} kind={kind} patch={patch} /></div> : null}
      {clientId && kind && point.city.trim() ? (
        <div className="@lg:col-span-2"><SaveAddressButton clientId={clientId} kind={kind} point={point} /></div>
      ) : null}
      {compact ? (
        <div className="@lg:col-span-2">
          <Button variant="ghost" className="h-auto! whitespace-normal! py-1.5! text-left" aria-expanded={showDetails} onClick={() => { setOpen(!showDetails) }}>
            {showDetails ? '▾' : '▸'} {t('orders.pointDetails')}
          </Button>
        </div>
      ) : null}
      {showDetails ? <PointDetails point={point} base={base} err={err} patch={patch} countries={countries.all} methods={methods.all} /> : null}
    </div>
    </div>
  )
}

interface SavedAddress {
  id: number
  kind: 'load' | 'unload' | 'legal' | 'postal'
  place: string
  country: number | null
  country_name: string | null
  city: string
  street: string
  postal_code: string
  lat: string | null
  lng: string | null
  contact: string
  note: string
}

/** Выбор точки из сохранённых адресов клиента (вкладка «Адреса» карточки): подставляет все поля точки. */
function SavedAddressPicker({ clientId, kind, patch }: { clientId: number; kind: 'load' | 'unload'; patch: (change: Partial<PointForm>) => void }) {
  const { t } = useTranslation()
  const list = useQuery({
    queryKey: ['addresses', 'client', clientId],
    queryFn: ({ signal }) => api.get<SavedAddress[]>('/addresses/', { client: clientId }, { signal }),
    staleTime: 30_000,
  })
  // сначала адреса нужного вида (погрузка/выгрузка), затем остальные (юридический, почтовый)
  const rows = [...(list.data ?? [])].sort((a, b) => Number(b.kind === kind) - Number(a.kind === kind))
  if (rows.length === 0) return null
  const label = (a: SavedAddress) => `${t(`parties.addresses.kinds.${a.kind}`)}: ${[a.place, a.city, a.street].filter(Boolean).join(', ')}`
  return (
    <Select
      label={t('parties.addresses.pickLabel')}
      value=""
      placeholder={t('parties.addresses.pick')}
      options={rows.map((a) => ({ value: String(a.id), label: label(a) }))}
      onChange={(v) => {
        const a = rows.find((x) => String(x.id) === v)
        if (!a) return
        patch({
          place: a.place, country: a.country ? String(a.country) : '', city: a.city, street: a.street, postal_code: a.postal_code,
          lat: a.lat ?? '', lng: a.lng ?? '', contact: a.contact, note: a.note,
        })
      }}
    />
  )
}

/** «Сохранить адрес»: кладёт точку в адреса клиента (потом подставляется выбором в карточке клиента). */
function SaveAddressButton({ clientId, kind, point }: { clientId: number; kind: 'load' | 'unload'; point: PointForm }) {
  const { t } = useTranslation()
  const save = useMutation({
    mutationFn: () =>
      api.post('/addresses/', {
        client: clientId,
        kind,
        place: point.place.trim(),
        country: point.country ? Number(point.country) : null,
        city: point.city.trim(),
        street: point.street,
        postal_code: point.postal_code,
        lat: point.lat.trim() || null,
        lng: point.lng.trim() || null,
        contact: point.contact,
        note: point.note,
      }),
    onSuccess: () => { pushToast('info', t('orders.addressSaved')) },
    onError: (error) => { pushToast('error', errorMessage(error, t)) },
  })
  return (
    <Button variant="ghost" disabled={save.isPending} onClick={() => { save.mutate() }}>
      {t('orders.saveAddress')}
    </Button>
  )
}

function PointDetails({ point, base, err, patch, countries, methods }: Omit<PointFieldsProps, 'compact'> & { countries: HandbookValue[]; methods: HandbookValue[] }) {
  const { t } = useTranslation()
  return (
    <>
      <DateInput withTime label={t('orders.windowTo')} value={point.window_to} error={err(`${base}window_to`)} onChange={(v) => { patch({ window_to: v }) }} />
      <Select label={t('orders.country')} value={point.country} placeholder={t('common.none')} options={handbookOptions(countries, point.country)} error={err(`${base}country`)} onChange={(v) => { patch({ country: v }) }} />
      <Select label={t('orders.method')} value={point.method} placeholder={t('common.none')} options={handbookOptions(methods, point.method)} error={err(`${base}method`)} onChange={(v) => { patch({ method: v }) }} />
      <TextField label={t('orders.pointContact')} value={point.contact} error={err(`${base}contact`)} onChange={(e) => { patch({ contact: e.target.value }) }} />
      <TextField label={t('orders.postalCode')} value={point.postal_code} error={err(`${base}postal_code`)} onChange={(e) => { patch({ postal_code: e.target.value }) }} />
      <div className="grid grid-cols-2 gap-2">
        <TextField label={t('orders.lat')} inputMode="decimal" value={point.lat} error={err(`${base}lat`)} onChange={(e) => { patch({ lat: e.target.value }) }} />
        <TextField label={t('orders.lng')} inputMode="decimal" value={point.lng} error={err(`${base}lng`)} onChange={(e) => { patch({ lng: e.target.value }) }} />
      </div>
      <TextArea fieldClassName="@lg:col-span-2" label={t('orders.pointNote')} value={point.note} error={err(`${base}note`)} onChange={(e) => { patch({ note: e.target.value }) }} />
    </>
  )
}

const STOP_KINDS: StopKind[] = ['load', 'transit', 'transfer', 'customs', 'unload']

/** Редактор расширенного маршрута: остановки по порядку (вид, адрес, окно, доли), порядок и состав меняются. */
function StopsEditor({ value, onChange, prefix, errors, clientId }: Props & { value: ConsignmentForm & { stops: StopForm[] } }) {
  const { t } = useTranslation()
  const err = (path: string) => errors[`${prefix}${path}`]
  const stops = value.stops
  const setStops = (next: StopForm[]) => { onChange({ ...value, stops: next }) }
  const patchStop = (index: number, change: Partial<StopForm>) => {
    setStops(stops.map((st, i) => (i === index ? { ...st, ...change } : st)))
  }
  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= stops.length) return
    const moved = stops[index]
    const other = stops[target]
    if (!moved || !other) return
    const next = [...stops]
    next[index] = other
    next[target] = moved
    setStops(next)
  }
  const add = () => {
    // новая промежуточная остановка встаёт перед последней (выгрузкой)
    const next = [...stops]
    next.splice(Math.max(stops.length - 1, 0), 0, emptyStop('transit'))
    setStops(next)
  }
  const kindOptions = STOP_KINDS.map((k) => ({ value: k, label: t(`orders.stopKinds.${k}`) }))
  return (
    <div className="space-y-2">
      {err('stops') ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{err('stops')}</p> : null}
      <ol className="space-y-2">
        {stops.map((stop, index) => {
          const base = `stops.${String(index)}.`
          const title = t('orders.stopN', { n: index + 1 })
          return (
            <li key={stop.key}>
              <section aria-label={title} className="space-y-2 rounded-control border border-line p-2">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase text-muted">{title}</h4>
                  <div className="flex items-end gap-1">
                    <Select label={t('orders.stopKind')} value={stop.kind} options={kindOptions} error={err(`${base}kind`)} onChange={(v) => { patchStop(index, { kind: v as StopKind }) }} />
                    <Button variant="ghost" aria-label={t('orders.moveStopUp', { n: index + 1 })} disabled={index === 0} onClick={() => { move(index, -1) }}>↑</Button>
                    <Button variant="ghost" aria-label={t('orders.moveStopDown', { n: index + 1 })} disabled={index === stops.length - 1} onClick={() => { move(index, 1) }}>↓</Button>
                    <Button variant="dangerGhost" aria-label={t('orders.removeStopN', { n: index + 1 })} disabled={stops.length <= 2} onClick={() => { setStops(stops.filter((_, i) => i !== index)) }}>
                      {t('common.delete')}
                    </Button>
                  </div>
                </div>
                <PointFields point={stop} base={base} err={err} clientId={clientId} kind={stop.kind === 'load' || stop.kind === 'unload' ? stop.kind : undefined} patch={(change) => { patchStop(index, change) }} />
                <fieldset className="grid grid-cols-3 gap-2">
                  <legend className="text-xs text-muted">{t('orders.stopShares')} — {t('orders.stopSharesHint')}</legend>
                  <TextField label={t('orders.weightKg')} inputMode="decimal" value={stop.weight_kg} error={err(`${base}weight_kg`)} onChange={(e) => { patchStop(index, { weight_kg: e.target.value }) }} />
                  <TextField label={t('orders.volumeM3')} inputMode="decimal" value={stop.volume_m3} error={err(`${base}volume_m3`)} onChange={(e) => { patchStop(index, { volume_m3: e.target.value }) }} />
                  <TextField label={t('orders.pallets')} inputMode="numeric" value={stop.pallets} error={err(`${base}pallets`)} onChange={(e) => { patchStop(index, { pallets: e.target.value }) }} />
                </fieldset>
              </section>
            </li>
          )
        })}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button icon={Plus} onClick={add}>{t('orders.addStop')}</Button>
        <Button variant="ghost" disabled={!canSimplify(stops)} onClick={() => {
          const [first, second] = stops
          if (first && second) onChange({ ...value, points: [first, second], stops: null })
        }}>
          {t('orders.simpleRoute')}
        </Button>
      </div>
    </div>
  )
}

/** Маршрут: по умолчанию погрузка и выгрузка (points), по кнопке - несколько остановок (stops). */
export function RouteFields({ value, onChange, prefix, errors, disabled, clientId }: Props) {
  const { t } = useTranslation()
  const err = (path: string) => errors[`${prefix}${path}`]
  const stops = value.stops
  if (stops !== null) {
    return (
      <fieldset disabled={disabled}>
        <StopsEditor value={{ ...value, stops }} onChange={onChange} prefix={prefix} errors={errors} clientId={clientId} />
      </fieldset>
    )
  }
  const patchPoint = (index: 0 | 1, change: Partial<PointForm>) => {
    const points: [PointForm, PointForm] = [value.points[0], value.points[1]]
    points[index] = { ...points[index], ...change }
    onChange({ ...value, points })
  }
  return (
    <fieldset disabled={disabled} className="space-y-2">
      {err('points') ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{err('points')}</p> : null}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {([0, 1] as const).map((index) => {
          const point = value.points[index]
          const base = `points.${String(index)}.`
          const title = t(index === 0 ? 'orders.loadPoint' : 'orders.unloadPoint')
          return (
            <section key={index} aria-label={title} className="space-y-2 rounded-control border border-line p-2">
              <h4 className="text-xs font-semibold uppercase text-muted">{title}</h4>
              <PointFields compact point={point} base={base} err={err} clientId={clientId} kind={index === 0 ? 'load' : 'unload'} patch={(change) => { patchPoint(index, change) }} />
            </section>
          )
        })}
      </div>
      <Button onClick={() => { onChange({ ...value, stops: toStops(value) }) }}>{t('orders.multiStops')}</Button>
    </fieldset>
  )
}

/** Груз и маршрут вместе (карточка груза на вкладке «Грузы»). */
export function ConsignmentFields(props: Props) {
  return (
    <div className="space-y-3">
      <CargoFields {...props} />
      <RouteFields {...props} />
    </div>
  )
}
