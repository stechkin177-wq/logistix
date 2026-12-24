import { api } from '../../shared/api/client'
import type { LoginResponse } from '../../shared/api/types'

/** Вход через мессенджер: человек подтверждает номер сам, секрет попытки знает только этот браузер. */
export type Channel = 'telegram' | 'whatsapp'
export const CHANNEL_NAME: Record<Channel, string> = { telegram: 'Telegram', whatsapp: 'WhatsApp' }

export interface Attempt { secret: string; link: string; channel: Channel; phone?: string }

export type CheckResult =
  | { status: 'waiting' | 'expired' | 'password' }
  | { status: 'failed'; reason: 'foreign' | 'hidden' }
  | { status: 'new'; phone: string; channel: Channel }
  | (LoginResponse & { status?: undefined })

export const startAttempt = (channel: Channel) => api.post<{ secret: string; link: string }>('/auth/messenger/', { channel, host: window.location.host }, { auth: false })
export const checkAttempt = (secret: string) => api.post<CheckResult>('/auth/messenger/check/', { secret }, { auth: false })

// попытка переживает перезагрузку вкладки: телефон может выгрузить страницу, пока открыт мессенджер
const KEY = 'logistix.entry'
export function loadAttempt(): Attempt | null {
  try {
    const raw = window.sessionStorage.getItem(KEY)
    return raw ? JSON.parse(raw) as Attempt : null
  } catch {
    return null
  }
}
export function saveAttempt(attempt: Attempt | null): void {
  try {
    if (attempt) window.sessionStorage.setItem(KEY, JSON.stringify(attempt))
    else window.sessionStorage.removeItem(KEY)
  } catch { /* хранилище недоступно: попытка живёт до перезагрузки */ }
}

const PATHS: Record<Channel, string> = {
  telegram: 'M21.9 4.3 18.7 19.6c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 9-8.1c.4-.3-.1-.5-.6-.2L6.5 13.4 1.7 11.9c-1-.3-1-1 .2-1.5l18.7-7.2c.9-.3 1.6.2 1.3 1.1z',
  whatsapp: 'M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 1.8a8.2 8.2 0 1 1-4.2 15.3l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8Zm-3.5 3.9c-.2 0-.5.1-.7.4-.3.3-1 .9-1 2.3s1 2.7 1.2 2.9c.1.2 2 3.2 5 4.4 2.4 1 2.9.8 3.5.7.5 0 1.7-.7 1.9-1.4.2-.6.2-1.2.2-1.3-.1-.2-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.1l-.8 1.1c-.2.2-.3.2-.6.1-.3-.2-1.2-.5-2.3-1.4-.8-.8-1.4-1.7-1.6-2-.2-.3 0-.4.1-.6l.5-.5.3-.5v-.5l-.9-2.1c-.2-.4-.4-.4-.6-.4h-.6Z',
}
export function ChannelIcon({ channel }: { channel: Channel }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 fill-current"><path d={PATHS[channel]} /></svg>
}

/** Крупные кнопки входа; фирменные цвета чуть темнее, чтобы белый текст читался. */
export const ENTRY_BUTTON = 'flex h-12 w-full items-center justify-center gap-2.5 rounded-xl px-4 text-[0.9375rem] font-semibold outline-offset-2 outline-brand-500 transition-colors focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-60'
export const CHANNEL_CLASS: Record<Channel, string> = {
  telegram: 'bg-[#1a78ab] text-white hover:bg-[#16678f]',
  whatsapp: 'bg-[#15803d] text-white hover:bg-[#126c33]',
}
