import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiError, errorMessage } from '../api/errors'
import { onApiWrite, type ApiWrite } from '../api/events'
import { pushedCount, pushToast } from './toast'

/** Запросы, о которых пользователю сообщать не нужно: служебные, фоновые и сообщения мессенджера. */
const SILENT = [/^\/auth\//, /^\/messenger\//, /\/read(-all)?\/$/, /\/preview\/$/, /\/render\/$/, /^\/profile\/interface\//, /^\/gps\/sync\//, /^\/gps\/refresh\//, /^\/company\/setup\/dismiss\//, /\/test\/$/,
  // черновик водителя сохраняется сам после каждой записи: её видно в списке, ошибка показана на экране
  /^\/driver\/trips\/\d+\/report\/(chat\/|submit\/)?$/]
const WAIT_MS = 150
/** Мутация может ждать обновления списков до показа своего уведомления - ждём её завершения, но не дольше. */
const MUTATION_WAIT_MS = 4000
const SETTLE_MS = 80

/** Что сказать об удавшейся записи, если экран не показал своего уведомления. */
export function writeKind(write: ApiWrite): 'created' | 'saved' | 'deleted' | 'done' {
  const method = write.method.toUpperCase()
  if (method === 'DELETE') return 'deleted'
  if (method === 'PUT' || method === 'PATCH') return 'saved'
  // POST на коллекцию (/clients/) - создание; POST на запись с действием (/trips/3/status/) - действие
  const segments = write.path.split('?')[0]?.split('/').filter(Boolean) ?? []
  const action = segments.some((segment, index) => /^\d+$/.test(segment) && index < segments.length - 1)
  return action ? 'done' : 'created'
}

/**
 * Запасное уведомление как у TransPRO: любое изменение данных заканчивается всплывающим окошком. Если за 150 мс после ответа
 * экран сам вызвал pushToast (с нужным текстом) - ничего не добавляем. Ошибки проверки полей (400/422) показывает форма.
 */
export function useWriteToasts(): void {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  useEffect(() => {
    let last = ''
    let lastAt = 0
    return onApiWrite((write) => {
      if (SILENT.some((rule) => rule.test(write.path.split('?')[0] ?? ''))) return
      const before = pushedCount()
      const started = Date.now()
      const decide = (): void => {
        if (pushedCount() !== before) return
        let message: string
        let kind: 'success' | 'error' = 'success'
        if (write.error === undefined) {
          message = t(`toast.${writeKind(write)}`)
        } else {
          const status = write.error instanceof ApiError ? write.error.status : 0
          if ([400, 401, 409, 422].includes(status) || (write.error instanceof ApiError && ['subscription_readonly', 'subscription_blocked', 'limit_exceeded'].includes(write.error.code))) return
          if (write.error instanceof DOMException && write.error.name === 'AbortError') return
          message = errorMessage(write.error, t)
          kind = 'error'
        }
        const now = Date.now()
        if (message === last && now - lastAt < 1000) return
        last = message
        lastAt = now
        pushToast(kind, message)
      }
      // пока идёт мутация экрана (например, обновление списков после удаления), её уведомление ещё может появиться
      const wait = (delay: number): void => {
        setTimeout(() => {
          if (queryClient.isMutating() > 0 && Date.now() - started < MUTATION_WAIT_MS) wait(100)
          else if (delay !== SETTLE_MS) wait(SETTLE_MS)
          else decide()
        }, delay)
      }
      wait(WAIT_MS)
    })
  }, [t, queryClient])
}
