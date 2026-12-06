import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { usePlatformSession } from '../../shared/auth/usePlatformSession'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { Plus, Trash2 } from '../../shared/ui/icons'
import type { BoardCity } from './api'
import { useBoardCities, useBoardSettings, useCreateBoardCity, useDeleteBoardCity, useSaveBoardSettings } from './hooks'
import { ManageHeader } from './ManageHeader'
import { IconButton } from '../../shared/ui/IconButton'

type NumKey = 'ttl_hours' | 'contact_views_per_day' | 'max_active_per_company'
const NUMS: NumKey[] = ['ttl_hours', 'contact_views_per_day', 'max_active_per_company']

const EMPTY_CITY = { name: '', region: '', lat: '', lon: '' }

/** Справочник городов с координатами: подсказка при публикации и поиск «в радиусе N км». */
function CitiesCard({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const cities = useBoardCities(q.trim())
  const create = useCreateBoardCity()
  const remove = useDeleteBoardCity()
  const [form, setForm] = useState(EMPTY_CITY)
  const [doomed, setDoomed] = useState<BoardCity | null>(null)
  const num = (v: string) => Number(v.replace(',', '.'))
  const ready = form.name.trim() !== '' && form.lat.trim() !== '' && form.lon.trim() !== '' && Number.isFinite(num(form.lat)) && Number.isFinite(num(form.lon))
  const rows = cities.data?.results ?? []
  return (
    <Card>
      <CardHeader title={t('platform.board.cities.title')} />
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted">{t('platform.board.cities.intro')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <TextField label={t('platform.board.cities.search')} placeholder={t('platform.board.cities.search')} hideLabel value={q} onChange={(e) => { setQ(e.target.value) }} />
          {cities.data ? <span className="pb-2 text-sm text-muted">{t('platform.board.cities.total', { count: cities.data.total })}</span> : null}
        </div>
        {canManage ? (
          <form className="grid gap-2 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); if (ready) create.mutate({ name: form.name.trim(), region: form.region.trim(), lat: num(form.lat), lon: num(form.lon) }, { onSuccess: () => { setForm(EMPTY_CITY) } }) }}>
            <TextField label={t('platform.board.cities.name')} value={form.name} onChange={(e) => { setForm({ ...form, name: e.target.value }) }} />
            <TextField label={t('platform.board.cities.region')} value={form.region} onChange={(e) => { setForm({ ...form, region: e.target.value }) }} />
            <TextField label={t('platform.board.cities.lat')} inputMode="decimal" value={form.lat} onChange={(e) => { setForm({ ...form, lat: e.target.value }) }} />
            <TextField label={t('platform.board.cities.lon')} inputMode="decimal" value={form.lon} onChange={(e) => { setForm({ ...form, lon: e.target.value }) }} />
            <div className="flex items-end"><Button type="submit" variant="primary" icon={Plus} disabled={!ready || create.isPending}>{t('platform.board.cities.add')}</Button></div>
          </form>
        ) : null}
        {create.isError ? <Banner kind="error">{errorMessage(create.error, t)}</Banner> : null}
        {cities.isError ? <Banner kind="error">{errorMessage(cities.error, t)}</Banner> : null}
        {cities.data && rows.length === 0 ? <p className="text-sm text-muted">{t('platform.board.cities.empty')}</p> : null}
        <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-md border border-line text-sm" data-testid="board-cities">
          {rows.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span><span className="font-medium">{c.name}</span> <span className="text-muted">{c.region} · {c.lat.toFixed(2)}, {c.lon.toFixed(2)}</span></span>
              {canManage ? <IconButton icon={Trash2} tone="danger" label={`${t('platform.board.cities.delete')}: ${c.name}`} onClick={() => { setDoomed(c) }} /> : null}
            </li>
          ))}
        </ul>
      </div>
      <ConfirmDialog open={doomed !== null} danger title={t('platform.board.cities.delete')} message={doomed ? t('platform.board.cities.deleteConfirm', { name: doomed.name }) : ''} busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setDoomed(null) }} onConfirm={() => { if (doomed) remove.mutate(doomed.id, { onSuccess: () => { setDoomed(null) } }) }} />
    </Card>
  )
}

/** Доска свободного транспорта: включение, срок жизни публикации и лимиты задаёт владелец платформы. */
export function BoardSettingsPage() {
  const { t } = useTranslation()
  const { session } = usePlatformSession()
  const canManage = Boolean(session?.permissions.includes('platform.board.manage'))
  const settings = useBoardSettings()
  const save = useSaveBoardSettings()
  const data = settings.data
  return (
    <div className="space-y-3">
      <ManageHeader active="board" />
      <Card>
        <CardHeader title={t('platform.board.title')} />
        <div className="space-y-3 p-4">
          <p className="text-sm text-muted">{t('platform.board.intro')}</p>
          {settings.isPending ? <Spinner /> : null}
          {settings.isError ? <Banner kind="error">{errorMessage(settings.error, t)}</Banner> : null}
          {data ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={data.enabled ? 'success' : 'neutral'}>{data.enabled ? t('platform.board.on') : t('platform.board.off')}</Badge>
                <span className="text-muted">{t('platform.board.active', { count: data.active_count })}</span>
              </div>
              <Checkbox label={t('platform.board.enabled')} checked={data.enabled} disabled={!canManage || save.isPending} onChange={(e) => { save.mutate({ enabled: e.target.checked }) }} />
              <div className="grid gap-3 sm:grid-cols-3">
                {NUMS.map((key) => (
                  <TextField
                    key={`${key}-${String(data[key])}`}
                    label={t(`platform.board.${key}`)}
                    inputMode="numeric"
                    defaultValue={String(data[key])}
                    disabled={!canManage}
                    onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n !== data[key]) save.mutate({ [key]: n }) }}
                  />
                ))}
              </div>
              {save.isError ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
              {!canManage ? <p className="text-xs text-muted">{t('platform.board.ownerOnly')}</p> : null}
              <p className="text-xs text-muted">{t('platform.board.note')}</p>
            </>
          ) : null}
        </div>
      </Card>
      <CitiesCard canManage={canManage} />
    </div>
  )
}
