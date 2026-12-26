import type { DriverTrip } from '../driver/types'

export interface PocketMeta {
  categories: { code: string; name: string }[]
  currencies: string[]
  base_currency: string
  vehicle: { id: number; plate: string; kind: string } | null
  trailer: { id: number; plate: string; kind: string } | null
  vehicles: { id: number; plate: string; kind: string }[]
  trailers: { id: number; plate: string; kind: string }[]
  trips: { id: number; number: string }[]
}
export interface RecentTrip { from_city: string; to_city: string; client_name: string; rate: string; currency: string }
export interface QuickTripBody { from_city: string; to_city: string; client_name: string; rate: string; currency: string; starts_at?: string; vehicle?: number; trailer?: number | null }
export type QuickTripResult = DriverTrip

export interface PocketExpense { id: number; title: string; category: string; amount: string; currency: string; expense_date: string; trip_number: string }
/** Суммы без курса на дату: в итог не вошли. */
export interface OtherCurrency { currency: string; income: string; expenses: string }
export interface ExpensesMonth { month: string; currency: string; total: string; other?: OtherCurrency[]; shares: { category: string; amount: string; percent: number }[]; results: PocketExpense[] }
/** receipt - проверенный чек: расход создаётся из него один раз, литры становятся заправкой. */
export interface ExpenseBody { category: string; amount: string; currency?: string; title?: string; date?: string; trip?: number | null; receipt?: number; liters?: string }
export interface ReceiptResult { document: number; status: string; fields: Record<string, string>; error: string; currency: string; same_exists: boolean }

export interface VehicleState {
  vehicle: { id: number; plate: string; kind: string; make?: string; model?: string } | null
  odometer_km?: number | null
  next_service?: { title: string; due_km: number | null; km_left: number | null; due_date: string | null; days_left: number | null } | null
  documents?: { title: string; expires_at: string; days_left: number | null }[]
  history?: { id: number; title: string; kind: string; done_date: string; odometer_km: number | null; amount: string | null }[]
}
export interface ServiceBody { kind: string; title: string; done_date?: string; odometer_km?: string; amount?: string; next_due_km?: string }

export interface Summary {
  month: string
  currency: string
  trips_count: number
  income: string
  expenses: string
  profit: string
  other?: OtherCurrency[]
  km: number
  liters: string
  fuel_per_100km: string | null
  cost_per_km: string | null
  trips: { id: number; number: string; route: string; income: string; expenses: string; profit: string }[]
}
