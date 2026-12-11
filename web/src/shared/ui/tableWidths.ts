import { createContext, useContext } from 'react'

/** Личные ширины колонок списков (хранятся на сервере у сотрудника). */
export interface TableWidthsApi {
  /** Сохранённые ширины списка: {колонка: px}. */
  widths: (tableId: string) => Record<string, number>
  /** Запомнить ширину колонки (width = null - вернуть по умолчанию). */
  commit: (tableId: string, column: string, width: number | null) => void
  /** Скрытые колонки списка (ключи). */
  hidden?: (tableId: string) => string[]
  /** Сохранить набор скрытых колонок списка (пустой - показать все). */
  setHidden?: (tableId: string, columns: string[]) => void
}

export const TableWidthsContext = createContext<TableWidthsApi | null>(null)

export const useTableWidthsApi = () => useContext(TableWidthsContext)

/** Списки, у которых ширину колонок можно тянуть мышью и сбрасывать в «Настроить интерфейс». */
export const RESIZABLE_TABLES = ['orders', 'consignments', 'trips', 'clients', 'carriers'] as const
export const MIN_COLUMN_WIDTH = 60
export const MAX_COLUMN_WIDTH = 1200

export interface TableColumnInfo {
  key: string
  /** Ключ перевода подписи колонки. */
  labelKey: string
  /** Колонку нельзя скрыть (название/номер записи - ссылка на неё). */
  locked?: boolean
}

/** Колонки списков для переключателя «Настроить интерфейс» (ключи совпадают с Column.key в самих списках). */
export const TABLE_COLUMNS: Record<(typeof RESIZABLE_TABLES)[number], TableColumnInfo[]> = {
  orders: [
    { key: 'number', labelKey: 'orders.number', locked: true },
    { key: 'client', labelKey: 'orders.client' },
    { key: 'route', labelKey: 'orders.route' },
    { key: 'carrier', labelKey: 'orders.carrier' },
    { key: 'status', labelKey: 'common.status' },
    { key: 'manager', labelKey: 'orders.manager' },
    { key: 'loading', labelKey: 'orders.loading' },
    { key: 'rate', labelKey: 'orders.rate' },
    { key: 'cost', labelKey: 'orders.cost' },
    { key: 'profit', labelKey: 'orders.profit' },
    { key: 'created', labelKey: 'parties.created' },
  ],
  consignments: [
    { key: 'name', labelKey: 'consignments.cargo', locked: true },
    { key: 'route', labelKey: 'consignments.route' },
    { key: 'order', labelKey: 'consignments.order' },
    { key: 'client', labelKey: 'consignments.client' },
    { key: 'size', labelKey: 'consignments.weightVolume' },
    { key: 'loading', labelKey: 'consignments.loading' },
  ],
  trips: [
    { key: 'number', labelKey: 'trips.number', locked: true },
    { key: 'status', labelKey: 'common.status' },
    { key: 'carrier', labelKey: 'trips.carrier' },
    { key: 'vehicle', labelKey: 'trips.vehicleDriver' },
    { key: 'orders', labelKey: 'trips.orders' },
    { key: 'cargo', labelKey: 'trips.cargo' },
    { key: 'carrier_price', labelKey: 'trips.carrierPrice' },
  ],
  clients: [
    { key: 'name', labelKey: 'parties.name', locked: true },
    { key: 'bin', labelKey: 'parties.binIin' },
    { key: 'type', labelKey: 'parties.type' },
    { key: 'status', labelKey: 'common.status' },
    { key: 'credit', labelKey: 'parties.creditLimit' },
    { key: 'orders', labelKey: 'parties.ordersCount' },
    { key: 'created', labelKey: 'parties.created' },
  ],
  carriers: [
    { key: 'name', labelKey: 'parties.name', locked: true },
    { key: 'bin', labelKey: 'parties.binIin' },
    { key: 'type', labelKey: 'parties.type' },
    { key: 'status', labelKey: 'common.status' },
    { key: 'rating', labelKey: 'parties.rating' },
    { key: 'created', labelKey: 'parties.created' },
  ],
}
