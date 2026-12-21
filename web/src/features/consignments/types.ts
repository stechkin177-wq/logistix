import type { ConsignmentRoute, OrderStop } from '../orders/types'

export interface ConsignmentPointRef {
  id: number
  kind: 'load' | 'unload'
  city: string
  window_from: string | null
}

export interface Consignment {
  id: number
  order: number
  order_number: string
  client: number
  client_name: string
  name: string
  weight_kg: string
  volume_m3: string
  pallets: number | null
  status_name: string
  points: ConsignmentPointRef[]
  /** Полный маршрут по порядку; может отсутствовать у старых ответов. */
  stops?: OrderStop[]
  route?: ConsignmentRoute
  trips_count: number
  location_status?: import('../tracking/types').LocationStatus
  current_stop?: number | null
}

export interface ConsignmentListParams {
  q: string
  client: number | null
  withoutTrip: boolean
  consolidated?: boolean
  /** только грузы, которые уже в рейсах */
  inTrip?: boolean
  /** где груз сейчас: planned, in_transit, at_stop, in_storage, delivered (пусто - любой) */
  location?: string
  page: number
  pageSize: number
}

/** Строка «Параметры груза» (сервер отдаёт числа строками). */
export interface BoxRow {
  id: number
  weight_kg: string | null
  package_type: number | null
  package_type_name?: string | null
  quantity: number
  ldm: string | null
  volume_m3: string | null
  length_cm: string | null
  width_cm: string | null
  height_cm: string | null
}

export type BoxInput = Omit<BoxRow, 'id' | 'package_type_name'> & { id?: number }

export interface ConsignmentBoxes {
  boxes: BoxRow[]
  summary: { places: number; weight_kg: string; volume_m3: string } | null
}
