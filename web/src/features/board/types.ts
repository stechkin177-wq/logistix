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
  /** Только при поиске по радиусу */
  distance_km?: number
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
  radius_km?: string
}

export interface ContactInfo { phone: string; email: string }

export interface City { id: number; name: string; region: string; lat: number; lon: number }

export interface Suggestion {
  source: 'trip' | 'vehicle' | 'none'
  city: string
  available_from: string | null
  trip_number: string
  vehicle: { plate: string; body_type: string; capacity_kg: number | null; volume_m3: string | null } | null
}

export interface AddCarrierResult { carrier_id: number; name: string; created: boolean }
