import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useCanWrite } from '../shared/auth/useCanWrite'
import { useSession } from '../shared/auth/useSession'
import { Dialog } from '../shared/ui/Dialog'
import { Banknote, Building2, CarFront, Package, ReceiptText, Route, Truck, Wrench, type LucideIcon } from '../shared/ui/icons'

interface Item { key: string; icon: LucideIcon; to: string; permission: string; module: string; tone: string }

/** Самое важное, что создаётся чаще всего: у каждого пункта свой цвет значка; видны только доступные пользователю. */
const ITEMS: Item[] = [
  { key: 'order', icon: Package, to: '/orders?new=1', permission: 'orders.create', module: 'logistics', tone: 'bg-brand-600 text-white' },
  { key: 'trip', icon: Route, to: '/trips?new=1', permission: 'trips.create', module: 'logistics', tone: 'bg-sky-600 text-white' },
  { key: 'invoice', icon: ReceiptText, to: '/finance/invoices/new', permission: 'finance.create', module: 'finance', tone: 'bg-emerald-600 text-white' },
  { key: 'repair', icon: Wrench, to: '/maintenance?new=1', permission: 'fleet.create', module: 'fleet', tone: 'bg-amber-500 text-white' },
  { key: 'advance', icon: Banknote, to: '/reports?advance=1', permission: 'finance.create', module: 'finance', tone: 'bg-teal-600 text-white' },
  { key: 'client', icon: Building2, to: '/clients?new=1', permission: 'clients.create', module: 'logistics', tone: 'bg-violet-600 text-white' },
  { key: 'carrier', icon: Truck, to: '/carriers?new=1', permission: 'carriers.create', module: 'forwarding', tone: 'bg-rose-600 text-white' },
  { key: 'vehicle', icon: CarFront, to: '/vehicles?new=1', permission: 'fleet.create', module: 'fleet', tone: 'bg-slate-600 text-white' },
]

/** Доступные пункты быстрого создания (нет ни одного - кнопку «+» не показываем). */
export function useQuickItems(): Item[] {
  const { hasModule } = useSession()
  const perms = ITEMS.map((i) => useCanWrite(i.permission)) // eslint-disable-line react-hooks/rules-of-hooks -- длина ITEMS постоянна
  return ITEMS.filter((i, idx) => perms[idx] && hasModule(i.module))
}

/** Окно «Создать» по кнопке «+» на нижней панели: крупные значки с подписью, выбор что создать. */
export function QuickCreate({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  return (
    <Dialog open title={t('nav.quickTitle')} onClose={onClose} width="max-w-md">
      <ul className="grid grid-cols-3 gap-3 pb-2">
        {items.map((i) => {
          const Icon = i.icon
          return (
            <li key={i.key}>
              <button type="button" onClick={() => { onClose(); void navigate(i.to) }} className="flex w-full flex-col items-center gap-2 rounded-card p-2 text-center active:scale-95 hover:bg-surface-2">
                <span className={`flex size-14 items-center justify-center rounded-2xl shadow-card ${i.tone}`}><Icon className="size-7" aria-hidden="true" /></span>
                <span className="text-xs font-medium leading-tight text-ink">{t(`nav.quick.${i.key}`)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}
