import { api } from '../../shared/api/client'
import type { Activity } from '../company/activity'

/** Подтверждение компании подписью ЭЦП (eGov Mobile, eGov Business): секрет знает только этот браузер. */
export interface EgovAttempt { secret: string; qr: string; mobile: string; business: string; expires_at: string }
export interface EgovSigned { full_name: string; company_name: string; bin: string; company: boolean }
export type EgovCheck =
  | { status: 'waiting'; running: boolean; opened: boolean }
  | { status: 'expired' }
  | { status: 'failed'; reason: 'canceled' | 'invalid' | 'service' }
  | ({ status: 'signed' } & EgovSigned)

export const startEgov = () => api.post<EgovAttempt>('/auth/egov/', { host: window.location.host }, { auth: false })
export const checkEgov = (secret: string) => api.post<EgovCheck>('/auth/egov/check/', { secret }, { auth: false })
/** Сервер ждёт подпись сам, до нескольких минут; ответ не важен, итог узнаёт `checkEgov`. */
export const runEgov = (secret: string) => { void api.post('/auth/egov/run/', { secret }, { auth: false }).catch(() => undefined) }

// телефон может выгрузить страницу, пока открыто приложение eGov
export interface EgovState { activity: Activity; attempt: EgovAttempt; signed?: EgovSigned }
const KEY = 'logistix.egov'
export function loadEgov(): EgovState | null {
  try {
    const raw = window.sessionStorage.getItem(KEY)
    return raw ? JSON.parse(raw) as EgovState : null
  } catch {
    return null
  }
}
export function saveEgov(state: EgovState | null): void {
  try {
    if (state) window.sessionStorage.setItem(KEY, JSON.stringify(state))
    else window.sessionStorage.removeItem(KEY)
  } catch { /* хранилище недоступно: подпись живёт до перезагрузки */ }
}
