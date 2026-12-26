import { describe, expect, it } from 'vitest'
import { changedOnly } from './changes'

describe('changedOnly', () => {
  it('уходят только изменённые поля и то, какими их видели', () => {
    const order = { comment: 'старый', client_rate: '100.00', labels: [1] }
    expect(changedOnly({ comment: 'старый', client_rate: '100.00' }, { comment: 'новый', client_rate: '100.00' }, order)).toEqual({ comment: 'новый', was: { comment: 'старый' } })
    expect(changedOnly({ comment: 'x' }, { comment: 'x' }, order)).toEqual({})
  })
})
