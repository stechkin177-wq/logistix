export type RuleState = 'overdue' | 'due_soon' | 'never' | 'ok'

export interface RuleStatus {
  rule_id: number; title: string; vehicle: number; plate: string; state: RuleState
  last_date: string | null; last_km: number | null; due_date: string | null; due_km: number | null; current_km: number | null
}
export interface Overview {
  rules: RuleStatus[]
  in_repair: { id: number; plate: string }[]
  low_stock: { id: number; name: string; unit: string; stock: string; min_stock: string }[]
  open_requests: number
  open_repairs: number
  warranty_soon: { id: number; title: string; plate: string; warranty_until: string }[]
}
export interface Rule {
  id: number; title: string; vehicle: number | null; plate: string; vehicle_kind: string
  interval_km: number | null; interval_days: number | null; is_active: boolean
}
export interface RulesData { results: Rule[]; status: RuleStatus[]; vehicle_kinds: { code: string; name: string }[] }
export interface RulePayload { title: string; vehicle?: number | null; vehicle_kind?: string; interval_km: number | null; interval_days: number | null }

export type RepairStatus = 'planned' | 'in_progress' | 'done' | 'cancelled'
export interface Repair {
  id: number; vehicle: number; plate: string; kind: string; status: RepairStatus; title: string; description: string
  category: string; category_name: string; supplier: number | null; supplier_name: string
  planned_date: string | null; done_date: string | null; odometer_km: number | null; warranty_until: string | null
  reported_by: string; created_at: string
}
export interface RepairsData {
  results: Repair[]
  categories: { code: string; name: string }[]
  vehicles: { id: number; plate: string }[]
}
export interface RepairPayload {
  vehicle?: number; title?: string; description?: string; category?: string; supplier?: number | null
  status?: RepairStatus; planned_date?: string | null; done_date?: string | null; warranty_until?: string | null
}

export interface Supplier { id: number; name: string; kind: 'sto' | 'parts' | 'both'; phone: string; address: string; note: string; is_active: boolean }
export interface Part { id: number; name: string; sku: string; unit: string; min_stock: string; stock: string; low: boolean; supplier: number | null; supplier_name: string; is_active: boolean }
export interface PartPayload { name: string; sku?: string; unit?: string; min_stock?: string; supplier?: number | null }
export interface Movement { id: number; kind: 'receipt' | 'writeoff' | 'inventory'; quantity: string; moved_on: string; plate: string; service: number | null; note: string }
export interface MovementPayload { kind: Movement['kind']; quantity: string; vehicle?: number | null; note?: string }
