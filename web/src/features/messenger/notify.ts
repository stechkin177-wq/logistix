import { useSyncExternalStore } from 'react'

/** Уведомления браузера о новых сообщениях: личный выбор сотрудника на этом устройстве + разрешение браузера. */
const KEY = 'logistix.messenger.notify'
const listeners = new Set<() => void>()

export const notificationsSupported = () => typeof window !== 'undefined' && 'Notification' in window

function readPref(): boolean {
  try { return localStorage.getItem(KEY) !== '0' } catch { return true }
}

function snapshot(): string {
  if (!notificationsSupported()) return 'unsupported'
  const permission = Notification.permission
  return permission === 'granted' ? (readPref() ? 'on' : 'off') : permission
}

function emit() { listeners.forEach((l) => { l() }) }

/** 'unsupported' | 'default' (ещё не спрашивали) | 'denied' (запретили в браузере) | 'on' | 'off'. */
export type NotifyState = 'unsupported' | 'default' | 'denied' | 'on' | 'off'

export function useNotifyState(): NotifyState {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb) } },
    snapshot,
    () => 'unsupported',
  ) as NotifyState
}

/** Включить: при первом разе браузер спросит разрешение. Возвращает итоговое состояние. */
export async function enableNotifications(): Promise<NotifyState> {
  if (!notificationsSupported()) return 'unsupported'
  if (Notification.permission === 'default') await Notification.requestPermission()
  if (Notification.permission === 'granted') {
    try { localStorage.setItem(KEY, '1') } catch { /* хранилище недоступно */ }
  }
  emit()
  return snapshot() as NotifyState
}

export function disableNotifications(): void {
  try { localStorage.setItem(KEY, '0') } catch { /* хранилище недоступно */ }
  emit()
}

export const notificationsOn = () => snapshot() === 'on'
