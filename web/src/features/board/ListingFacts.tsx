import { useTranslation } from 'react-i18next'
import { useFormat } from '../../shared/format/useFormat'
import type { Listing } from './types'

export const listingTitle = (l: Pick<Listing, 'city' | 'region'>) => (l.region ? `${l.city}, ${l.region}` : l.city)

/** Параметры машины и окно готовности: общий вид для витрины и «моих публикаций». */
export function ListingFacts({ listing: l }: { listing: Listing }) {
  const { t } = useTranslation()
  const { date } = useFormat()
  const parts = [
    l.body_type || null,
    l.capacity_kg ? t('board.fact.capacity', { value: String(l.capacity_kg / 1000).replace('.', ',') }) : null,
    l.volume_m3 ? t('board.fact.volume', { value: Number(l.volume_m3).toLocaleString('ru-RU') }) : null,
  ].filter(Boolean)
  return (
    <div className="space-y-0.5 text-sm">
      {parts.length > 0 ? <p>{parts.join(' · ')}</p> : null}
      <p className="text-muted">{l.available_to ? t('board.fact.window', { from: date(l.available_from), to: date(l.available_to) }) : t('board.fact.from', { from: date(l.available_from) })}</p>
      {l.directions ? <p className="text-muted">{t('board.fact.directions', { value: l.directions })}</p> : null}
      {l.comment ? <p className="text-muted">{l.comment}</p> : null}
    </div>
  )
}
