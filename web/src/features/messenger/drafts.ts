import { useSyncExternalStore } from 'react'

/** Черновики сообщений по разговорам: пока вкладка открыта, недописанное не теряется при переключении. */
const drafts = new Map<number, string>()
const listeners = new Set<() => void>()
let version = 0

export function getDraft(id: number): string { return drafts.get(id) ?? '' }

export function setDraft(id: number, text: string): void {
  if ((drafts.get(id) ?? '') === text) return
  if (text) drafts.set(id, text); else drafts.delete(id)
  version += 1
  listeners.forEach((l) => { l() })
}

/** Выход из аккаунта: недописанное не достаётся следующему вошедшему. */
export function clearDrafts(): void {
  drafts.clear()
  version += 1
  listeners.forEach((l) => { l() })
}

/** Подписка списка разговоров: пометка «Черновик» обновляется по мере набора. */
export function useDraftsVersion(): number {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => version, () => 0)
}
