import type { Session } from '../api/types'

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
