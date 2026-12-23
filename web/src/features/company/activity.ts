import { ApiError, errorMessage } from '../../shared/api/errors'

/** Чем занимается компания (коды совпадают с сервером). */
export type Activity = 'solo' | 'carrier' | 'forwarder' | 'forwarder_carrier'
export const ACTIVITIES: Activity[] = ['solo', 'carrier', 'forwarder', 'forwarder_carrier']
/** Типы компаний; одиночка заводится только при регистрации. */
export const COMPANY_ACTIVITIES: Activity[] = ['carrier', 'forwarder', 'forwarder_carrier']

/** Ошибка смены типа: «нет в тарифе» показываем понятным текстом. */
export function activityError(error: unknown, t: Parameters<typeof errorMessage>[1]): string {
  return error instanceof ApiError && error.code === 'module_not_in_plan' ? t('activity.notInPlan') : errorMessage(error, t)
}
