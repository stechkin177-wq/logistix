import { createContext } from 'react'

/**
 * Место под шапку страницы вне прокручиваемой области (создаёт AppLayout).
 * undefined - слота нет, шапка рисуется на месте; null - слот ещё не смонтирован.
 */
export const HeaderSlotContext = createContext<HTMLElement | null | undefined>(undefined)

/** Место под пояснение к странице: первая строка прокручиваемой области (создаёт AppLayout). */
export const HintSlotContext = createContext<HTMLElement | null | undefined>(undefined)

/** Место под кнопки страницы в верхней полосе, рядом с названием раздела (создаёт AppLayout). */
export const BarSlotContext = createContext<HTMLElement | null | undefined>(undefined)

/** Место под название страницы в верхней полосе на компьютере, слева от кнопок (создаёт AppLayout). */
export const TitleSlotContext = createContext<HTMLElement | null | undefined>(undefined)
