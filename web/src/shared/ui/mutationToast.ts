import { MutationCache } from '@tanstack/react-query'
import i18n from '../i18n'
import { pushToast } from './toast'

/** Уведомление: ключ перевода, параметры текста и признак удаления в корзину (добавляет «Можно вернуть из корзины»). */
export interface MutationNotice {
  key: string
  params?: Record<string, unknown>
  trash?: boolean
}

/** Функция по ответу сервера и аргументам мутации (имя, номер, вариант текста); null - ничего не показывать. Типы аргументов задаёт вызывающий. */
type NoticeFn = { bivarianceHack(data: unknown, variables: unknown): MutationNotice | string | null }['bivarianceHack']

/** Значение meta.toast: ключ перевода либо функция. */
export type ToastMeta = string | NoticeFn

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** Ключ перевода конкретного уведомления об успехе («Клиент создан») либо функция, выбирающая текст; показывается зелёным после успешной записи. */
      toast?: ToastMeta
      /** Для строкового toast: удаление в корзину (добавляет описание). */
      trash?: boolean
    }
  }
}

/** Кэш мутаций с общим обработчиком: у мутации задан meta.toast - после успеха показываем конкретное зелёное уведомление. */
export function makeMutationCache(): MutationCache {
  return new MutationCache({
    onSuccess: (data, variables, _context, mutation) => {
      const meta = mutation.meta
      if (!meta?.toast) return
      const raw = typeof meta.toast === 'string' ? { key: meta.toast, trash: meta.trash } : meta.toast(data, variables)
      if (!raw) return
      const notice = typeof raw === 'string' ? { key: raw } : raw
      pushToast('success', i18n.t(notice.key, notice.params), undefined, notice.trash ? i18n.t('toast.trashHint') : undefined)
    },
  })
}
