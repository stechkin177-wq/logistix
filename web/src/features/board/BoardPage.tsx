import { useState } from 'react'
import { BodyTypeSelect } from '../../shared/handbooks/BodyTypeSelect'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { DateInput } from '../../shared/ui/DateInput'
import { EmptyState } from '../../shared/ui/EmptyState'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Select } from '../../shared/ui/Select'
import { Spinner } from '../../shared/ui/Spinner'
import { Tabs } from '../../shared/ui/Tabs'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Phone, Plus, Radar, Search, Truck } from '../../shared/ui/icons'
import { CityField } from './CityField'
import { useAddToCarriers, useListings, useOpenContact } from './hooks'
import { listingTitle, ListingFacts } from './ListingFacts'
import { MyListings } from './MyListings'
import type { ContactInfo, Listing, ListingFilters } from './types'

function ListingCard({ listing }: { listing: Listing }) {
  const { t } = useTranslation()
  const open = useOpenContact()
  const add = useAddToCarriers()
  const [contact, setContact] = useState<ContactInfo | null>(null)
  const canAdd = contact !== null || listing.contact_opened
  return (
    <Card className="space-y-2 p-3" data-testid="listing">
      <div>
        <p className="font-semibold">{listingTitle(listing)}</p>
        <p className="text-sm text-muted">{listing.company_name}{listing.distance_km !== undefined ? ` · ${t('board.distance', { km: listing.distance_km })}` : ''}</p>
      </div>
      <ListingFacts listing={listing} />
      {contact ? (
        <div className="space-y-0.5 rounded-md bg-surface-2 p-2 text-sm">
          <a className="font-semibold text-brand-700 underline" href={`tel:${contact.phone}`}>{contact.phone}</a>
          {contact.email ? <p><a className="underline" href={`mailto:${contact.email}`}>{contact.email}</a></p> : null}
        </div>
      ) : (
        <Button icon={Phone} disabled={open.isPending} onClick={() => { open.mutate(listing.id, { onSuccess: setContact }) }}>{t('board.contact.show')}</Button>
      )}
      {canAdd ? (
        add.data ? <p className="text-sm text-emerald-700 dark:text-emerald-300">{add.data.created ? t('board.carrier.added', { name: add.data.name }) : t('board.carrier.exists', { name: add.data.name })}</p>
          : <WriteButton permission="carriers.create" icon={Plus} disabled={add.isPending} onClick={() => { add.mutate(listing.id) }}>{t('board.carrier.add')}</WriteButton>
      ) : null}
      {open.isError ? <Banner kind="error">{errorMessage(open.error, t)}</Banner> : null}
      {add.isError ? <Banner kind="error">{errorMessage(add.error, t)}</Banner> : null}
    </Card>
  )
}

function Showcase() {
  const { t } = useTranslation()
  const [filters, setFilters] = useState<ListingFilters>({})
  const list = useListings(filters)
  const set = (patch: ListingFilters) => { setFilters({ ...filters, ...patch }) }
  const rows = list.data?.results ?? []
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('board.showcase.intro')}</p>
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <CityField label={t('board.fields.city')} hideLabel placeholder={t('board.fields.city')} value={filters.city ?? ''} onChange={(v) => { set({ city: v, ...(v.trim() === '' ? { radius_km: '' } : {}) }) }} />
        <Select label={t('board.filters.radius')} hideLabel value={filters.radius_km ?? ''} placeholder={t('board.filters.radiusAny')} options={[50, 100, 200, 300, 500, 1000].map((km) => ({ value: String(km), label: t('board.filters.radiusKm', { km }) }))} onChange={(v) => { set({ radius_km: v }) }} />
        <BodyTypeSelect label={t('board.fields.bodyType')} placeholder={t('board.fields.bodyType')} hideLabel value={filters.body_type ?? ''} onChange={(v) => { set({ body_type: v }) }} />
        <TextField label={t('board.filters.minCapacity')} placeholder={t('board.filters.minCapacity')} hideLabel inputMode="numeric" value={filters.min_capacity_kg ?? ''} onChange={(e) => { set({ min_capacity_kg: e.target.value.replace(/\D/g, '') }) }} />
        <DateInput label={t('board.filters.date')} placeholder={t('board.filters.date')} hideLabel value={filters.date ?? ''} onChange={(v) => { set({ date: v }) }} />
      </div>
      {list.isPending ? <Spinner /> : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      {list.data && rows.length === 0 ? <Card><EmptyState icon={Radar} title={t('board.showcase.empty')} hint={t('board.showcase.emptyHint')} /></Card> : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((l) => <ListingCard key={l.id} listing={l} />)}
      </div>
    </div>
  )
}

/** «Свободный транспорт»: витрина для экспедиторов (board.view) и «Мои публикации» перевозчика (board.publish). */
export function BoardPage() {
  const { t } = useTranslation()
  const { session } = useSession()
  const canView = Boolean(session?.permissions.includes('board.view') && session.modules.includes('forwarding'))
  const canPublish = Boolean(session?.permissions.includes('board.publish') && session.modules.includes('fleet'))
  const tabs = [
    ...(canView ? [{ key: 'find', icon: Search, label: t('board.tabs.find') }] : []),
    ...(canPublish ? [{ key: 'mine', icon: Truck, label: t('board.tabs.mine') }] : []),
  ]
  const [tab, setTab] = useState<string | null>(null)
  const active = tab ?? tabs[0]?.key ?? 'find'
  return (
    <div className="space-y-3">
      <PageHeader icon={Radar} title={t('board.title')} />
      {tabs.length > 1 ? <Tabs label={t('board.tabsLabel')} active={active} tabs={tabs} onChange={setTab} /> : null}
      {active === 'find' && canView ? <Showcase /> : null}
      {active === 'mine' && canPublish ? <MyListings /> : null}
    </div>
  )
}
