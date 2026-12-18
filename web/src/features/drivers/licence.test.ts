import { describe, expect, it } from 'vitest'
import { licenceOf, type DriverDocument } from './types'

const doc = (over: Partial<DriverDocument>): DriverDocument => ({ id: 1, driver: 1, doc_type: 3, doc_type_name: '', kind: 'other', number: '', issued_by: '', extra: {}, issued_at: null, expires_at: null, notes: '', ...over })

describe('права водителя', () => {
  it('поля карточки важнее документа; пусто - из «Водительского удостоверения»', () => {
    const docs = [doc({ doc_type_name: 'Водительское удостоверение', number: 'ВУ-1', expires_at: '2027-01-10' }), doc({ doc_type_name: 'Медсправка', number: 'M-1', expires_at: '2026-01-01' })]
    expect(licenceOf({ license_number: '', license_categories: 'C', license_expires: null, documents: docs })).toEqual({ number: 'ВУ-1', categories: 'C', expires: '2027-01-10' })
    expect(licenceOf({ license_number: 'KZ-7', license_categories: '', license_expires: '2028-02-02', documents: docs })).toEqual({ number: 'KZ-7', categories: '', expires: '2028-02-02' })
    expect(licenceOf({ license_number: '', license_categories: '', license_expires: null, documents: [] })).toEqual({ number: '', categories: '', expires: null })
  })
})
