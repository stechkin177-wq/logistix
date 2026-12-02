export interface Listing {
  id: number
  company_name: string
  city: string
  region: string
  body_type: string
  capacity_kg: number | null
  volume_m3: string | null
  available_from: string
  available_to: string | null
  directions: string
  comment: string
  created_at: string
  expires_at: string
  contact_opened: boolean
}

export interface MyListing extends Listing {
  views_count: number
  active: boolean
  withdrawn_at: string | null
}

export interface PublishBody {
  city: string
  region?: string
  body_type?: string
  capacity_kg?: number
  volume_m3?: string
  available_from: string
  available_to?: string | null
  directions?: string
  comment?: string
  consent: boolean
}

export interface ListingFilters {
  city?: string
  body_type?: string
  min_capacity_kg?: string
  date?: string
}

export interface ContactInfo { phone: string; email: string }
