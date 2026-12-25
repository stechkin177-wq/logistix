import { useNewFromUrl } from '../../shared/hooks/useNewFromUrl'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Tabs } from '../../shared/ui/Tabs'
import { CalendarClock, CircleDot, ClipboardCheck, LayoutDashboard, ListChecks, Package, Store, Wrench } from '../../shared/ui/icons'
import { ChecklistTab, InspectionsTab } from './InspectionTabs'
import { OverviewTab, RepairsTab, RulesTab } from './Tabs1'
import { TiresTab } from './Tires'
import { StockTab, SuppliersTab } from './Tabs2'

const ICONS = {
  overview: LayoutDashboard, rules: CalendarClock, repairs: Wrench, inspections: ClipboardCheck, checklist: ListChecks, tires: CircleDot, stock: Package, suppliers: Store,
}

/** Раздел «Техобслуживание»: обзор парка, регламенты ТО, ремонты и заявки, склад запчастей, поставщики. */
export function MaintenancePage() {
  const { t } = useTranslation()
  const openNew = useNewFromUrl()
  const [tab, setTab] = useState(openNew ? 'repairs' : 'overview')
  const tabs = Object.entries(ICONS).map(([key, icon]) => ({ key, icon, label: t(`maintenance.tabs.${key}`) }))
  return (
    <div className="space-y-3">
      <PageHeader icon={Wrench} title={t('maintenance.title')} />
      <Tabs pinned label={t('maintenance.tabsLabel')} active={tab} onChange={setTab} tabs={tabs} />
      {tab === 'overview' ? <OverviewTab goTo={setTab} /> : null}
      {tab === 'rules' ? <RulesTab /> : null}
      {tab === 'repairs' ? <RepairsTab openNew={openNew} /> : null}
      {tab === 'inspections' ? <InspectionsTab /> : null}
      {tab === 'checklist' ? <ChecklistTab /> : null}
      {tab === 'tires' ? <TiresTab /> : null}
      {tab === 'stock' ? <StockTab /> : null}
      {tab === 'suppliers' ? <SuppliersTab /> : null}
    </div>
  )
}
