/** Дашборд-конструктор: какие карточки есть, что им нужно (модули и права) и набор по умолчанию.

Набор по умолчанию зависит от того, чем занимается компания (по включённым модулям):
перевозчик (свой парк), экспедитор (привлечённые перевозчики) или и то, и другое.
Личный набор сотрудника хранится на сервере (/api/profile/interface/ → dashboard).
*/

export type CardSize = 'S' | 'M' | 'W'
export type CardId = 'pulse' | 'plan' | 'todo' | 'money' | 'work' | 'status' | 'top' | 'terms' | 'chat' | 'loads' | 'cargo' | 'insp' | 'fx' | 'map' | 'now' | 'drv' | 'veh' | 'own' | 'fuel' | 'docs'

export interface CardDef {
  id: CardId
  /** все эти модули должны быть включены; иначе карточка видна в списке «нужен модуль» */
  modules: string[]
  /** хотя бы одна группа модулей (для «Сроков»: автопарк или водители) */
  anyModules?: string[]
  /** без этих прав карточку не предлагаем вовсе (данных всё равно не будет) */
  permissions: string[]
  anyPermissions?: string[]
  size: CardSize
}

export const CARDS: CardDef[] = [
  { id: 'pulse', modules: ['logistics'], permissions: ['orders.view'], size: 'W' },
  { id: 'plan', modules: ['logistics', 'fleet'], permissions: ['orders.view'], size: 'W' },
  { id: 'todo', modules: [], permissions: [], size: 'M' },
  { id: 'money', modules: ['finance'], permissions: ['finance.view'], size: 'W' },
  { id: 'work', modules: ['logistics'], permissions: ['orders.view'], size: 'W' },
  { id: 'status', modules: ['logistics'], permissions: ['orders.view'], size: 'M' },
  { id: 'top', modules: ['logistics', 'forwarding'], permissions: ['orders.view'], size: 'M' },
  { id: 'terms', modules: [], anyModules: ['fleet', 'drivers'], permissions: [], anyPermissions: ['fleet.view', 'drivers.view'], size: 'M' },
  { id: 'chat', modules: ['messenger'], permissions: ['messenger.use'], size: 'M' },
  { id: 'loads', modules: ['logistics'], permissions: ['orders.view'], size: 'M' },
  { id: 'cargo', modules: ['logistics'], permissions: ['orders.view'], size: 'M' },
  { id: 'insp', modules: ['fleet', 'driver_app'], permissions: ['fleet.view'], size: 'M' },
  { id: 'fx', modules: ['finance'], permissions: ['finance.view'], size: 'M' },
  { id: 'map', modules: ['fleet', 'gps'], permissions: ['gps.view'], size: 'W' },
  { id: 'now', modules: ['fleet'], permissions: ['fleet.view'], size: 'M' },
  { id: 'drv', modules: ['drivers'], permissions: ['drivers.view'], size: 'M' },
  { id: 'veh', modules: ['logistics', 'finance', 'fleet'], permissions: ['finance.view'], size: 'M' },
  { id: 'own', modules: ['logistics', 'finance', 'fleet', 'forwarding'], permissions: ['finance.view'], size: 'M' },
  { id: 'fuel', modules: ['fleet'], permissions: ['fleet.view'], size: 'M' },
  { id: 'docs', modules: ['logistics'], permissions: ['orders.view'], size: 'M' },
]

const BY_ID = new Map(CARDS.map((c) => [c.id, c]))

export type Preset = 'car' | 'fwd' | 'mix'

export const PRESETS: Record<Preset, CardId[]> = {
  // сначала деньги и работа во всю ширину, ниже карточки парами
  car: ['pulse', 'map', 'todo', 'plan', 'terms', 'loads', 'money', 'work', 'now', 'drv', 'veh', 'fuel', 'status', 'insp', 'chat'],
  fwd: ['pulse', 'todo', 'loads', 'money', 'work', 'cargo', 'docs', 'status', 'top', 'chat'],
  mix: ['pulse', 'map', 'todo', 'plan', 'terms', 'loads', 'money', 'work', 'cargo', 'own', 'veh', 'status', 'top', 'docs', 'insp', 'chat'],
}

export interface Access {
  hasModule: (code: string) => boolean
  hasPermission: (code: string) => boolean
}

/** Чем занимается компания - по модулям: экспедирование и свой парк, только одно или другое. */
export function presetFor({ hasModule }: Pick<Access, 'hasModule'>): Preset {
  const own = hasModule('fleet') || hasModule('drivers')
  if (hasModule('forwarding')) return own ? 'mix' : 'fwd'
  return 'car'
}

/** Модули, которых не хватает карточке (пусто - можно показывать). */
export function missingModules(card: CardDef, { hasModule }: Pick<Access, 'hasModule'>): string[] {
  const lack = card.modules.filter((m) => !hasModule(m))
  if (card.anyModules && !card.anyModules.some((m) => hasModule(m))) lack.push(...card.anyModules)
  return lack
}

/** Права на данные карточки есть (иначе её не предлагаем). */
export function permitted(card: CardDef, { hasPermission }: Pick<Access, 'hasPermission'>): boolean {
  if (!card.permissions.every((p) => hasPermission(p))) return false
  return !card.anyPermissions || card.anyPermissions.some((p) => hasPermission(p))
}

export const available = (card: CardDef, access: Access) => permitted(card, access) && missingModules(card, access).length === 0

export interface Board { cards: CardId[]; sizes: Partial<Record<CardId, CardSize>> }
export interface StoredBoard { cards?: string[]; sizes?: Record<string, string> }

export const isCardId = (id: string): id is CardId => BY_ID.has(id as CardId)
export const cardDef = (id: CardId): CardDef => BY_ID.get(id) as CardDef

/** Набор на экране: свой сохранённый или по умолчанию; карточки без модуля или прав выпадают. */
export function resolveBoard(stored: StoredBoard | undefined, access: Access): Board {
  const saved = stored?.cards?.filter(isCardId)
  const ids = saved && stored?.cards?.length ? saved : PRESETS[presetFor(access)]
  const cards = ids.filter((id) => available(cardDef(id), access))
  const sizes: Board['sizes'] = {}
  for (const [id, size] of Object.entries(stored?.sizes ?? {})) {
    if (isCardId(id) && cards.includes(id) && (size === 'S' || size === 'M' || size === 'W')) sizes[id] = size
  }
  return { cards, sizes }
}

export const sizeOf = (board: Board, id: CardId): CardSize => board.sizes[id] ?? cardDef(id).size

/** Ширина на сетке: на телефоне всегда во всю ширину, на планшете две колонки, на компьютере шесть. */
export const SPAN: Record<CardSize, string> = {
  S: 'md:col-span-1 lg:col-span-2',
  M: 'md:col-span-1 lg:col-span-3',
  W: 'md:col-span-2 lg:col-span-6',
}
