import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useReadyInvoices } from '../features/finance/hooks'
import { useCanWrite } from '../shared/auth/useCanWrite'
import { useSession } from '../shared/auth/useSession'
import { Dialog } from '../shared/ui/Dialog'
import { Banknote, Building2, Package, ReceiptText, Route, Truck, Wrench, type LucideIcon } from '../shared/ui/icons'

interface Item { key: string; icon: LucideIcon; to: string; permission: string; module: string; tone: string }

/** Состав и порядок «+» утверждены владельцем. «Счёт» - не новый счёт, а список подготовленных системой после рейсов. */
const ITEMS: Item[] = [
  { key: 'order', icon: Package, to: '/orders?new=1', permission: 'orders.create', module: 'logistics', tone: 'from-[#3b7bff] to-[#1550d8]' },
  { key: 'trip', icon: Route, to: '/trips?new=1', permission: 'trips.create', module: 'logistics', tone: 'from-sky-400 to-sky-600' },
  { key: 'client', icon: Building2, to: '/clients?new=1', permission: 'clients.create', module: 'logistics', tone: 'from-violet-400 to-violet-700' },
  { key: 'carrier', icon: Truck, to: '/carriers?new=1', permission: 'carriers.create', module: 'forwarding', tone: 'from-rose-400 to-rose-600' },
  { key: 'invoice', icon: ReceiptText, to: '/finance/ready', permission: 'finance.update', module: 'finance', tone: 'from-green-400 to-green-600' },
  { key: 'advance', icon: Banknote, to: '/reports?advance=1', permission: 'finance.create', module: 'finance', tone: 'from-teal-400 to-teal-600' },
  { key: 'repair', icon: Wrench, to: '/maintenance?new=1', permission: 'fleet.create', module: 'fleet', tone: 'from-amber-400 to-amber-600' },
]

/** Доступные пункты «+» (нет ни одного - кнопку не показываем). */
export function useQuickItems(): Item[] {
  const { hasModule } = useSession()
  const perms = ITEMS.map((i) => useCanWrite(i.permission)) // eslint-disable-line react-hooks/rules-of-hooks -- длина ITEMS постоянна
  return ITEMS.filter((i, idx) => perms[idx] && hasModule(i.module))
}

/** Окно «+» снизу экрана: крупные цветные значки с подписью. */
export function QuickCreate({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const ready = useReadyInvoices().data?.count ?? 0
  return (
    <Dialog open title={t('nav.quickTitle')} onClose={onClose} width="max-w-md">
      <ul className="grid grid-cols-4 gap-x-1 gap-y-4 pb-3 pt-1">
        {items.map((i) => {
          const Icon = i.icon
          return (
            <li key={i.key} className="min-w-0">
              <button type="button" onClick={() => { onClose(); void navigate(i.to) }} className="relative flex w-full flex-col items-center gap-2 text-center active:scale-95">
                <span className={`relative flex size-[58px] items-center justify-center rounded-[19px] bg-gradient-to-br text-white shadow-md ${i.tone}`}>
                  <Icon className="size-[26px]" aria-hidden="true" />
                  {i.key === 'invoice' && ready > 0 ? (
                    <span title={t('dashboard.cards.todo.ready', { count: ready })} aria-label={t('dashboard.cards.todo.ready', { count: ready })} className="absolute -right-1.5 -top-1.5 min-w-[22px] rounded-full border-2 border-surface bg-red-600 px-1 text-xs font-semibold leading-[18px]">{ready > 99 ? '99+' : ready}</span>
                  ) : null}
                </span>
                <span className="max-w-full text-xs font-medium leading-tight text-ink">{t(`nav.quick.${i.key}`)}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}
