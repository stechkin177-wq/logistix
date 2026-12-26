import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { changedOnly } from '../../../shared/forms/changes'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../../shared/forms/useFocusInvalid'
import { useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { FormBanner } from '../../../shared/ui/FormBanner'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { useHaul } from '../../company/haul'
import { usePatchTrip } from '../hooks'
import type { Trip } from '../types'
import { TripFields, tripExtraFromApi, tripExtraPayload, validateTrip, type TripFormState } from './TripFields'

const KNOWN = /^(carrier|contract|vehicle|trailer|driver|vehicle_plate|driver_name|carrier_price|currency|driver_phone|trailer_plate|own_transport|carrier_contact|transport_type|load_method|unload_method|vat_rate|note|forwarder)$/

/** Основные поля рейса: перевозчик, техника, водитель, цена. Сохранение - PATCH только редактируемых полей. */
export function TripMainForm({ trip }: { trip: Trip }) {
  const { t } = useTranslation()
  const currencies = useHandbookValues('currency')
  const canUpdate = useCanWrite('trips.update')
  const patch = usePatchTrip()
  const { haulOf, mixed } = useHaul()
  const formRef = useRef<HTMLFormElement>(null)
  const stateOf = (from: Trip): TripFormState => ({
    carrier: from.carrier !== null ? { id: from.carrier, label: from.carrier_name ?? `#${String(from.carrier)}` } : null,
    vehicle: from.vehicle ? { id: from.vehicle, label: from.vehicle_plate || `#${String(from.vehicle)}` } : null,
    trailer: from.trailer ? { id: from.trailer, label: `#${String(from.trailer)}` } : null,
    driver: from.driver ? { id: from.driver, label: from.driver_name || `#${String(from.driver)}` } : null,
    vehicle_plate: from.vehicle_plate,
    driver_name: from.driver_name,
    carrier_price: from.carrier_price ?? '0',
    currency: String(from.currency),
    contract: from.contract ? String(from.contract) : '',
    ...tripExtraFromApi(from),
    own_transport: haulOf(from) === 'own' || (haulOf(from) === null && mixed),
  })
  const [form, setForm] = useState<TripFormState>(() => stateOf(trip))
  // какой рейс видел человек: правка отправляет только отличия, чужие изменения не затираются
  const [opened, setOpened] = useState(() => ({ form, trip }))
  const reopen = (fresh: Trip) => {
    const state = stateOf(fresh)
    setOpened({ form: state, trip: fresh })
    setForm(state)
  }
  if (trip.updated_at !== opened.trip.updated_at && !patch.isPending && JSON.stringify(form) === JSON.stringify(opened.form)) reopen(trip)
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  useFocusInvalid(formRef, errors)

  const submit = () => {
    const local = validateTrip(form, t)
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local, banner: undefined })
      return
    }
    setErrors(NO_ERRORS)
    // номер, статус, грузы и is_consolidated сервер отвергает: их здесь нет
    const payload = (f: TripFormState) => ({
      carrier: f.carrier?.id ?? null,
      vehicle: f.vehicle?.id ?? null,
      trailer: f.trailer?.id ?? null,
      driver: f.driver?.id ?? null,
      ...(f.vehicle === null ? { vehicle_plate: f.vehicle_plate.trim() } : {}),
      ...(f.driver === null ? { driver_name: f.driver_name.trim() } : {}),
      contract: f.contract ? Number(f.contract) : null,
      ...tripExtraPayload(f),
      // прежняя отметка «свой транспорт» у рейса без машины не теряется при правке других полей
      ...(f.own_transport && opened.trip.own_transport ? { own_transport: true } : {}),
      carrier_price: f.carrier_price.trim(),
      ...(f.currency ? { currency: Number(f.currency) } : {}),
    })
    patch.mutate(
      { id: trip.id, body: changedOnly({ ...payload(opened.form), ...(opened.trip.own_transport === undefined ? {} : { own_transport: opened.trip.own_transport }) }, payload(form), opened.trip) },
      { onSuccess: reopen, onError: (error) => { setErrors(serverErrors(error, t, (path) => KNOWN.test(path))) } },
    )
  }

  return (
    <form ref={formRef} noValidate className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (canUpdate) submit() }}>
      <FormBanner message={errors.banner} />
      <TripFields
        form={form}
        errors={errors.fields}
        currencies={currencies.values.filter((c) => c.is_active || c.id === trip.currency)}
        disabled={!canUpdate}
        withContract
        withoutPrice={trip.carrier_price == null}
        onChange={(key, value) => { setForm((f) => ({ ...f, [key]: value })) }}
      />
      <div className="flex justify-end">
        <WriteButton permission="trips.update" variant="primary" type="submit" disabled={patch.isPending}>
          {patch.isPending ? t('common.saving') : t('common.save')}
        </WriteButton>
      </div>
    </form>
  )
}
