import { clearDrafts } from '../../features/messenger/drafts'
import type { Session } from '../api/types'

const SAVED = 'logistix.driver-session'

/** Последняя сессия водителя - на той же вкладке, что и вход: без связи приложение открывается по ней. */
export function saveDriverSession(session: Session): void {
  try {
    if (session.permissions.includes('driver.use')) window.sessionStorage.setItem(SAVED, JSON.stringify(session))
    else window.sessionStorage.removeItem(SAVED)
  } catch { /* закрытый режим браузера: просто не сохраняем */ }
}
export function savedDriverSession(): Session | null {
  try {
    return JSON.parse(window.sessionStorage.getItem(SAVED) ?? 'null') as Session | null
  } catch {
    return null
  }
}
/** Выход и вход: сохранённая сессия и кэш данных водителя (рейсы, профиль) стираются - на общем телефоне ничего не остаётся. */
export async function clearDriverData(): Promise<void> {
  try { window.sessionStorage.removeItem(SAVED) } catch { /* нечего стирать */ }
  clearDrafts()
  if (typeof caches === 'undefined') return
  await caches.delete('driver-api-v1').catch(() => false)
}

/** Только вход в мобильную версию (роль «Водитель»): офисные страницы такому пользователю недоступны. */
export function isDriverOnly(session: Session | null | undefined): boolean {
  return !!session && session.permissions.length > 0 && session.permissions.every((p) => p === 'driver.use')
}

/** Владелец-водитель («карман»): приложение водителя плюс финансы, офисных справочников нет. Его стартовая страница - /driver. */
export function isPocketOwner(session: Session | null | undefined): boolean {
  if (!session) return false
  const has = (code: string) => session.permissions.includes(code)
  return has('driver.use') && has('finance.view') && !has('drivers.view')
}
