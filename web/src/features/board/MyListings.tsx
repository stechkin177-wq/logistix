import { localDate } from '../../shared/format/today'
import { useEffect, useRef, useState } from 'react'
import { BodyTypeSelect } from '../../shared/handbooks/BodyTypeSelect'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Plus, Radar } from '../../shared/ui/icons'
import { CityField } from './CityField'
import { useExtend, useMyListings, usePublish, useSuggestion, useWithdraw } from './hooks'
import { listingTitle, ListingFacts } from './ListingFacts'

const today = () => localDate()

function PublishDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const publish = usePublish()
  const [form, setForm] = useState({ city: '', region: '', body_type: '', capacity_t: '', volume_m3: '', available_from: today(), available_to: '', directions: '', comment: '', consent: false })
  const set = (patch: Partial<typeof form>) => { setForm({ ...form, ...patch }) }
  // автозаполнение из рейса и машины: один раз, и только пустые поля (то, что уже ввёл пользователь, не затираем)
  const suggestion = useSuggestion()
  const filled = useRef(false)
  const [hint, setHint] = useState('')
  useEffect(() => {
    const s = suggestion.data
    if (!s || filled.current || s.source === 'none') return
    filled.current = true
    setForm((f) => ({
      ...f,
      city: f.city || s.city,
      available_from: s.available_from && s.available_from > f.available_from ? s.available_from : f.available_from,
      body_type: f.body_type || s.vehicle?.body_type || '',
      capacity_t: f.capacity_t || (s.vehicle?.capacity_kg ? String(s.vehicle.capacity_kg / 1000).replace('.', ',') : ''),
      volume_m3: f.volume_m3 || s.vehicle?.volume_m3 || '',
    }))
    setHint(s.source === 'trip' ? t('board.publish.filledTrip', { number: s.trip_number }) : t('board.publish.filledVehicle'))
  }, [suggestion.data, t])
  const ready = form.city.trim() !== '' && form.available_from !== '' && form.consent
  const submit = () => {
    const kg = form.capacity_t.trim() ? Math.round(Number(form.capacity_t.replace(',', '.')) * 1000) : undefined
    publish.mutate({
      city: form.city.trim(), region: form.region.trim(), body_type: form.body_type.trim(),
      ...(kg && kg > 0 ? { capacity_kg: kg } : {}),
      ...(form.volume_m3.trim() ? { volume_m3: form.volume_m3.replace(',', '.') } : {}),
      available_from: form.available_from, available_to: form.available_to || null,
      directions: form.directions.trim(), comment: form.comment.trim(), consent: form.consent,
    }, { onSuccess: onClose })
  }
  return (
    <Dialog open title={t('board.publish.title')} onClose={onClose} busy={publish.isPending} footer={<><Button onClick={onClose} disabled={publish.isPending}>{t('common.cancel')}</Button><Button variant="primary" disabled={!ready || publish.isPending} onClick={submit}>{publish.isPending ? t('common.saving') : t('board.publish.submit')}</Button></>}>
      <div className="space-y-2">
        <p className="text-xs text-muted">{t('board.publish.hint')}</p>
        {hint ? <Banner kind="info">{hint}</Banner> : null}
        <CityField label={t('board.fields.city')} required value={form.city} onChange={(v) => { set({ city: v }) }} />
        <TextField label={t('board.fields.region')} value={form.region} maxLength={120} onChange={(e) => { set({ region: e.target.value }) }} />
        <BodyTypeSelect label={t('board.fields.bodyType')} hint={t('board.fields.bodyTypeHint')} value={form.body_type} onChange={(v) => { set({ body_type: v }) }} />
        <div className="grid grid-cols-2 gap-2">
          <TextField label={t('board.fields.capacity')} inputMode="decimal" value={form.capacity_t} onChange={(e) => { set({ capacity_t: e.target.value }) }} />
          <TextField label={t('board.fields.volume')} inputMode="decimal" value={form.volume_m3} onChange={(e) => { set({ volume_m3: e.target.value }) }} />
          <TextField label={t('board.fields.from')} type="date" required value={form.available_from} onChange={(e) => { set({ available_from: e.target.value }) }} />
          <TextField label={t('board.fields.to')} type="date" value={form.available_to} onChange={(e) => { set({ available_to: e.target.value }) }} />
        </div>
        <TextField label={t('board.fields.directions')} value={form.directions} maxLength={255} onChange={(e) => { set({ directions: e.target.value }) }} />
        <TextField label={t('board.fields.comment')} value={form.comment} maxLength={500} onChange={(e) => { set({ comment: e.target.value }) }} />
        <Checkbox label={t('board.publish.consent')} checked={form.consent} onChange={(e) => { set({ consent: e.target.checked }) }} />
        {publish.isError ? <Banner kind="error">{errorMessage(publish.error, t)}</Banner> : null}
      </div>
    </Dialog>
  )
}

/** Мои публикации перевозчика: «Готов к погрузке», продление («Всё ещё свободен?») и снятие. Общий блок для сайта и кармана. */
export function MyListings() {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const mine = useMyListings()
  const extend = useExtend()
  const withdraw = useWithdraw()
  const [adding, setAdding] = useState(false)
  const rows = mine.data?.results ?? []
  const failure = extend.error ?? withdraw.error
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted">{t('board.mine.intro')}</p>
        <WriteButton permission="board.publish" variant="primary" icon={Plus} onClick={() => { setAdding(true) }}>{t('board.mine.new')}</WriteButton>
      </div>
      {mine.isPending ? <Spinner /> : null}
      {mine.isError ? <Banner kind="error">{errorMessage(mine.error, t)}</Banner> : null}
      {failure ? <Banner kind="error">{errorMessage(failure, t)}</Banner> : null}
      {mine.data && rows.length === 0 ? <Card><EmptyState icon={Radar} title={t('board.mine.empty')} hint={t('board.mine.emptyHint')} /></Card> : null}
      {rows.map((l) => (
        <Card key={l.id} className="space-y-2 p-3" data-testid="my-listing">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">{listingTitle(l)}</p>
            <Badge tone={l.active ? 'success' : 'neutral'}>{l.active ? t('board.mine.active') : l.withdrawn_at ? t('board.mine.withdrawn') : t('board.mine.expired')}</Badge>
          </div>
          <ListingFacts listing={l} />
          <p className="text-xs text-muted">{l.active ? t('board.mine.until', { when: dateTime(l.expires_at) }) : null} {t('board.mine.views', { count: l.views_count })}</p>
          {l.withdrawn_at === null ? (
            <div className="flex flex-wrap gap-2">
              <WriteButton permission="board.publish" disabled={extend.isPending} onClick={() => { extend.mutate(l.id) }}>{l.active ? t('board.mine.extend') : t('board.mine.renew')}</WriteButton>
              {l.active ? <WriteButton permission="board.publish" variant="dangerSoft" disabled={withdraw.isPending} onClick={() => { withdraw.mutate(l.id) }}>{t('board.mine.withdraw')}</WriteButton> : null}
            </div>
          ) : null}
        </Card>
      ))}
      {adding ? <PublishDialog onClose={() => { setAdding(false) }} /> : null}
    </div>
  )
}
