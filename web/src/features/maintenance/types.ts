export type RuleState = 'overdue' | 'due_soon' | 'never' | 'ok' | 'no_km'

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
  tires_attention?: TireAttention[]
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
  /** Стоимость из финансов; null - не внесена или нет права. */
  cost?: string | null; cost_currency?: string | null; paid_on?: string | null
}
export interface RepairsData {
  results: Repair[]
  categories: { code: string; name: string }[]
  vehicles: { id: number; plate: string }[]
}
export interface CostPayload { cost?: string; cost_currency?: string; paid_on?: string }
export interface RepairPayload extends CostPayload {
  vehicle?: number; title?: string; description?: string; category?: string; supplier?: number | null
  status?: RepairStatus; planned_date?: string | null; done_date?: string | null; warranty_until?: string | null
}

export interface Supplier { id: number; name: string; kind: 'sto' | 'parts' | 'both'; phone: string; address: string; note: string; is_active: boolean }
export interface Part { id: number; name: string; sku: string; unit: string; min_stock: string; stock: string; low: boolean; supplier: number | null; supplier_name: string; is_active: boolean }
export interface PartPayload { name: string; sku?: string; unit?: string; min_stock?: string; supplier?: number | null }
export interface Movement { id: number; kind: 'receipt' | 'writeoff' | 'inventory'; quantity: string; moved_on: string; plate: string; service: number | null; note: string }
export interface MovementPayload { kind: Movement['kind']; quantity: string; vehicle?: number | null; note?: string }

export interface InspectionItemDef { id: number | null; title: string; vehicle_kind: string; is_critical: boolean; is_active: boolean }
export interface Checklist { items: InspectionItemDef[]; block_on_critical: boolean; vehicle_kinds: { code: string; name: string }[] }
export interface InspectionRow {
  id: number; vehicle: number; plate: string; kind: 'pre' | 'post'; status: 'ok' | 'defects'; driver_name: string; trip_number: string
  odometer_km: number | null; created_at: string; note: string; defects: number; critical: boolean
  results?: { id: number; title: string; is_critical: boolean; ok: boolean; comment: string; repair: number | null; repair_status: string }[]
}
export interface InspectionForm {
  vehicle: { id: number; plate: string; kind: string }
  vehicles: { id: number; plate: string; kind: string }[]
  items: { id: number; title: string; is_critical: boolean }[]
  last: { created_at: string; status: 'ok' | 'defects' } | null
  blocking: string[]
  block_enabled: boolean
}
export interface InspectionPayload {
  trip: number; vehicle: number; kind: 'pre' | 'post'; odometer_km?: number | null; lat?: number | null; lon?: number | null
  note?: string; client_id: string; results: { item: number; ok: boolean; comment: string }[]
}

export interface PhotoRow { id: number; name: string; size: number; content_type: string; created_at: string; inspection: number | null; repair: number | null }
export type PhotoTarget = { inspection: number } | { repair: number }

export type TireStatus = 'stock' | 'mounted' | 'scrapped'
export type TireState = 'ok' | 'soon' | 'mileage' | 'damaged' | 'scrapped'
export interface Tire {
  id: number; number: string; brand: string; model: string; size: string; season: 'summer' | 'winter' | 'all'
  status: TireStatus; vehicle: number | null; plate: string; position: string; mounted_at: string | null
  km: number; resource_km: number; left_km: number; needs_replacement: boolean; note: string; state: TireState
}
export interface TireEvent { id: number; kind: string; date: string; plate: string; position: string; odometer_km: number | null; km: number | null; note: string }
export interface TiresData { results: Tire[]; vehicles: { id: number; plate: string; kind: string }[]; default_resource_km: number; warn_percent: number }
export interface TireScheme { vehicle: { id: number; plate: string; kind: string }; positions: { code: string; label: string; tire: Tire | null }[] }
export interface TirePayload { number?: string; brand?: string; model?: string; size?: string; season?: string; resource_km?: number; km_before?: number; note?: string }
export interface TireAttention { id: number; number: string; plate: string; position: string; state: TireState; km: number; resource_km: number }
