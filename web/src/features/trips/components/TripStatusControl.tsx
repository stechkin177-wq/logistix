import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { useCanWrite } from '../../../shared/auth/useCanWrite'
import { useSession } from '../../../shared/auth/useSession'
import { toInputDateTime } from '../../../shared/format/datetime'
import { selectableValues, useHandbookValues } from '../../../shared/handbooks/useHandbook'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { StatusMenu, StatusPill } from '../../../shared/ui/StatusMenu'
import { Button } from '../../../shared/ui/Button'
import { Dialog } from '../../../shared/ui/Dialog'
import { DateInput } from '../../../shared/ui/DateInput'
import { TextArea, TextField } from '../../../shared/ui/TextField'
import { pushToast } from '../../../shared/ui/toast'
import { useChangeTripStatus } from '../hooks'
import type { Trip } from '../types'

/** Системный код статуса «Завершён»: выход из него требует права и причины. */
const COMPLETED = 'COMPLETED'
const REVERT_PERMISSION = 'trips.revert_completed'
/** Обычный путь рейса: одна кнопка следующего шага по коду статуса (остальные переходы - в списке). */
const FLOW = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS', 'UNLOADING', 'COMPLETED']
/** Шаги, при которых можно сразу внести официальный пробег (выезд и завершение). */
const ODOMETER_STEPS = ['IN_PROGRESS', 'COMPLETED']

/**
 * Статус рейса: с правом trips.update - выпадающий список (POST /trips/{id}/status/), иначе значок.
 * Выход из «Завершён» доступен только с правом trips.revert_completed и запрашивает причину.
 */
export function TripStatusControl({ trip, layout, big = false }: {
  /** Кнопка следующего шага во всю ширину, действием: «Отметить прибытие на выгрузку». */
  big?: boolean
  trip: Pick<Trip, 'id' | 'number' | 'status' | 'status_name' | 'status_bg_color' | 'status_text_color' | 'last_completed_at'>
  /** Своя раскладка: кнопка следующего шага и список статусов выдаются раздельно (короткая строка на телефоне). */
  layout?: (parts: { next: ReactNode; select: ReactNode }) => ReactNode
}) {
  const { t } = useTranslation()
  const { session, hasPermission } = useSession()
  const canUpdate = useCanWrite('trips.update')
  const statuses = useHandbookValues('trip_status')
  const change = useChangeTripStatus()
  const [pending, setPending] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [odo, setOdo] = useState<{ status: number; code: string } | null>(null)
  const [day, setDay] = useState('')
  const [vehicleKm, setVehicleKm] = useState('')
  const [trailerKm, setTrailerKm] = useState('')
  if (!canUpdate || statuses.all.length === 0) {
    const badge = trip.status_bg_color ? <StatusPill name={trip.status_name} bg={trip.status_bg_color} fg={trip.status_text_color} /> : <Badge tone="info">{trip.status_name}</Badge>
    return layout ? <>{layout({ next: null, select: badge })}</> : badge
  }

  const current = statuses.all.find((s) => s.id === trip.status)
  const leavingLocked = current?.code === COMPLETED && !hasPermission(REVERT_PERMISSION)
  const target = pending === null ? undefined : statuses.all.find((s) => s.id === pending)
  // следующий шаг: ближайший по обычному пути статус, который есть в справочнике компании
  const flowIndex = FLOW.indexOf(current?.code ?? '')
  const nextStatus = flowIndex < 0 ? undefined : FLOW.slice(flowIndex + 1)
    .map((code) => statuses.all.find((s) => s.code === code && s.is_active))
    .find((s) => s !== undefined)
  const today = toInputDateTime(new Date().toISOString(), session?.company.timezone).slice(0, 10)
  // рейс уже завершали и вернули в работу: предлагаем прежний день, чтобы он не переехал в другой месяц
  const openOdo = (status: number, code: string) => {
    setDay(trip.last_completed_at ? toInputDateTime(trip.last_completed_at, session?.company.timezone).slice(0, 10) : today)
    setOdo({ status, code })
  }
  const closeOdo = () => { setOdo(null); setVehicleKm(''); setTrailerKm(''); setError(undefined); change.reset() }
  const submitOdo = () => {
    if (!odo) return
    const completing = odo.code === COMPLETED
    const km = (v: string) => (v.trim() === '' ? undefined : Number(v))
    const values = { vehicle_km: km(vehicleKm), trailer_km: km(trailerKm) }
    if (Object.values(values).some((v) => v !== undefined && (!Number.isInteger(v) || v < 0))) { setError(t('trips.odometerInvalid')); return }
    if (completing && !day) { setError(t('errors.invalidDate')); return }
    change.mutate(
      { id: trip.id, status: odo.status, ...(completing && (day !== today || trip.last_completed_at) ? { completed_on: day } : {}), ...(values.vehicle_km !== undefined ? { vehicle_km: values.vehicle_km } : {}), ...(values.trailer_km !== undefined ? { trailer_km: values.trailer_km } : {}) },
      { onSuccess: closeOdo, onError: (e) => { setError(errorMessage(e, t)) } },
    )
  }
  const stepForward = () => {
    if (!nextStatus) return
    if (ODOMETER_STEPS.includes(nextStatus.code) && !(nextStatus.code === 'IN_PROGRESS' && current?.code === 'UNLOADING')) {
      openOdo(nextStatus.id, nextStatus.code)
      return
    }
    change.mutate({ id: trip.id, status: nextStatus.id }, { onError: (e) => { pushToast('error', errorMessage(e, t)) } })
  }
  const close = () => { setPending(null); setReason(''); setError(undefined); change.reset() }

  const submitRevert = () => {
    if (pending === null) return
    if (!reason.trim()) { setError(t('trips.revertReasonRequired')); return }
    change.mutate(
      { id: trip.id, status: pending, reason: reason.trim() },
      { onSuccess: close, onError: (e) => { setError(errorMessage(e, t)) } },
    )
  }

  const nextNode = nextStatus ? (
    <Button variant="primary" className={big ? 'h-12! w-full rounded-card! text-base! font-semibold! shadow-lg' : 'h-7! shrink-0 rounded-full! px-2.5! text-xs!'} onClick={stepForward} disabled={change.isPending}>
      {big ? t(`trips.track.next.${nextStatus.code}`) : t('trips.nextStep', { status: nextStatus.name })}
    </Button>
  ) : null
  const selectNode = (
    <StatusMenu
      name={trip.status_name}
      bg={trip.status_bg_color}
      fg={trip.status_text_color}
      value={trip.status}
      ariaLabel={t('trips.statusOf', { number: trip.number })}
      disabled={change.isPending}
      options={selectableValues(statuses.all, trip.status).map((s) => ({
        id: s.id,
        name: s.name,
        disabled: leavingLocked && s.id !== trip.status,
        title: leavingLocked && s.id !== trip.status ? t('trips.revertNoPermission') : undefined,
      }))}
      onSelect={(next) => {
        if (current?.code === COMPLETED) {
          setPending(next) // причина обязательна: ставим статус только после диалога
          return
        }
        if (statuses.all.find((s) => s.id === next)?.code === COMPLETED) { openOdo(next, COMPLETED); return }
        change.mutate({ id: trip.id, status: next }, { onError: (e) => { pushToast('error', errorMessage(e, t)) } })
      }}
    />
  )

  return (
    <>
      {layout ? (
        <div onClick={(e) => { e.stopPropagation() }}>{layout({ next: nextNode, select: selectNode })}</div>
      ) : (
        <div className="inline-flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => { e.stopPropagation() }}>
          {nextNode}
          {selectNode}
        </div>
      )}
      <Dialog
        open={odo !== null}
        title={t('trips.odometerTitle', { status: statuses.all.find((x) => x.id === odo?.status)?.name ?? '' })}
        onClose={closeOdo}
        busy={change.isPending}
        footer={
          <>
            <Button onClick={closeOdo} disabled={change.isPending}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={submitOdo} disabled={change.isPending}>{t('trips.odometerConfirm')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Banner kind="error">{error}</Banner> : null}
          {odo?.code === COMPLETED ? <DateInput label={t('trips.completedOn')} required value={day} max={today} hint={t('trips.completedOnHint')} onChange={setDay} /> : null}
          <p className="text-sm text-muted">{t('trips.odometerHint')}</p>
          <TextField label={t('trips.vehicleKm')} inputMode="numeric" value={vehicleKm} onChange={(e) => { setVehicleKm(e.target.value) }} />
          <TextField label={t('trips.trailerKm')} inputMode="numeric" value={trailerKm} onChange={(e) => { setTrailerKm(e.target.value) }} />
        </div>
      </Dialog>
      <Dialog
        open={pending !== null}
        title={t('trips.revertTitle')}
        onClose={close}
        busy={change.isPending}
        footer={
          <>
            <Button onClick={close} disabled={change.isPending}>{t('common.cancel')}</Button>
            <Button variant="primary" onClick={submitRevert} disabled={change.isPending}>{t('trips.revertConfirm')}</Button>
          </>
        }
      >
        <div className="space-y-3">
          {error ? <Banner kind="error">{error}</Banner> : null}
          <p className="text-sm">{t('trips.revertMessage', { number: trip.number, status: target?.name ?? '' })}</p>
          <TextArea
            label={t('trips.revertReason')}
            required
            value={reason}
            maxLength={1000}
            onChange={(e) => { setReason(e.target.value) }}
          />
        </div>
      </Dialog>
    </>
  )
}
