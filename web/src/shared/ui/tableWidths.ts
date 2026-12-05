import { createContext, useContext } from 'react'

/** Личные ширины колонок списков (хранятся на сервере у сотрудника). */
export interface TableWidthsApi {
  /** Сохранённые ширины списка: {колонка: px}. */
  widths: (tableId: string) => Record<string, number>
  /** Запомнить ширину колонки (width = null - вернуть по умолчанию). */
  commit: (tableId: string, column: string, width: number | null) => void
}

export const TableWidthsContext = createContext<TableWidthsApi | null>(null)

export const useTableWidthsApi = () => useContext(TableWidthsContext)

/** Списки, у которых ширину колонок можно тянуть мышью и сбрасывать в «Настроить интерфейс». */
export const RESIZABLE_TABLES = ['orders', 'consignments', 'trips', 'clients', 'carriers'] as const
export const MIN_COLUMN_WIDTH = 60
export const MAX_COLUMN_WIDTH = 1200
