import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { Banner } from '../../../shared/ui/Banner'
import { Button } from '../../../shared/ui/Button'
import { Dialog } from '../../../shared/ui/Dialog'
import { TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { pushToast } from '../../../shared/ui/toast'
import { LABEL_CLASS } from '../../../shared/ui/fieldStyles'
import { useAddToTrip, useTripList } from '../../trips/hooks'
import type { Trip } from '../../trips/types'
import type { Consignment } from '../types'

const CLOSED = ['COMPLETED', 'CANCELLED']

/** «Добавить в консолидацию»: выбранные грузы (достаточно одного) добавляются в существующий рейс (без завершённых и отменённых); груз другого заказа делает рейс сборным («1+1»). */
export function AddToConsolidationDrawer({ selected, onClose, onAdded }: { selected: Consignment[]; onClose: () => void; onAdded: () => void }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<Trip | null>(null)
  const [error, setError] = useState<string | undefined>()
  const list = useTripList({ q, order: null, status: null, carrier: null, consolidated: false, page: 1, pageSize: 50 })
  const add = useAddToTrip()
  const trips = (list.data?.results ?? []).filter((trip) => !CLOSED.includes(trip.status_code ?? ''))

  const submit = () => {
    if (!pick) return
    setError(undefined)
    add.mutate(
      { id: pick.id, ids: selected.map((c) => c.id) },
      {
        onSuccess: (trip) => {
          pushToast('success', t('consignments.addedToTrip', { number: trip.number }), { label: t('trips.openTrip'), to: `/trips/${String(trip.id)}` })
          onAdded()
        },
        onError: (e) => { setError(errorMessage(e, t)) },
      },
    )
  }

  return (
    <Dialog fullOnMobile width="max-w-xl"
      open
      title={t('consignments.addToConsolidation')}
      onClose={onClose}
      busy={add.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={add.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission="trips.update" variant="primary" onClick={submit} disabled={add.isPending || !pick}>
            {add.isPending ? t('common.saving') : t('consignments.addToTripSubmit')}
          </WriteButton>
        </>
      }
    >
      <div className="space-y-3">
        {error ? <Banner kind="error">{error}</Banner> : null}
        <p className="text-xs text-muted">{t('consignments.selectedCargo', { count: selected.length })}: {selected.map((c) => c.name).join(', ')}</p>
        <section aria-labelledby="consolidation-pick" className="space-y-1">
          <h3 id="consolidation-pick" className={LABEL_CLASS}>{t('consignments.pickConsolidatedTrip')}</h3>
          <TextField label={t('common.search')} type="search" placeholder={t('trips.searchPlaceholder')} value={q} onChange={(e) => { setQ(e.target.value) }} />
          {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
          <ul role="radiogroup" aria-labelledby="consolidation-pick" className="divide-y divide-line rounded-control border border-line text-sm">
            {trips.length === 0 ? (
              <li className="px-2 py-1 text-xs text-muted">{list.isFetching ? t('combobox.loading') : t('consignments.noConsolidatedTrips')}</li>
            ) : (
              trips.map((trip) => (
                <li key={trip.id}>
                  <label className="flex cursor-pointer items-center gap-2 px-2 py-1">
                    <input type="radio" name="consolidated-trip" checked={pick?.id === trip.id} onChange={() => { setPick(trip) }} />
                    <span className="font-medium">{trip.number}</span>
                    <span className="text-muted">{[trip.status_name, trip.carrier_name, trip.orders.map((o) => o.number).join(', ')].filter(Boolean).join(' · ')}</span>
                  </label>
                </li>
              ))
            )}
          </ul>
        </section>
      </div>
    </Dialog>
  )
}
