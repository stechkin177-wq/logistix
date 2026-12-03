export type FieldKind = 'text' | 'number' | 'yesno' | 'date' | 'choice'
export type ReportStatus = 'draft' | 'submitted' | 'accepted' | 'rejected'

export interface ReportField {
  code: string
  label: string
  kind: FieldKind
  required: boolean
  options: string[]
  id?: number
  is_active?: boolean
  is_system?: boolean
}

export interface ReportLine {
  id?: number
  kind: 'expense' | 'fuel'
  category: string
  category_name?: string
  amount: string
  currency: string
  liters: string | null
  spent_on: string
  note: string
  transferred?: boolean
}

export type ReportValues = Record<string, string | boolean>

export interface Report {
  id: number
  status: ReportStatus
  trip_id: number
  trip_number: string
  driver_name: string
  vehicle_plate: string
  submitted_at: string | null
  reviewed_at: string | null
  review_note: string
  totals: { by_currency: Record<string, number>; liters: number }
  values?: ReportValues
  schema?: ReportField[]
  lines?: ReportLine[]
}

export interface HandbookOption { code: string; name: string }

export interface DriverReportData {
  fields: ReportField[]
  categories: HandbookOption[]
  currencies: HandbookOption[]
  report: Report
}

export interface ReportList { results: Report[]; counts: Partial<Record<ReportStatus, number>> }
