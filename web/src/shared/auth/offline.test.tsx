import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSession } from '../../test/fixtures'
import { localDate } from '../format/today'
import { savedDriverSession, saveDriverSession } from './driver'
import { sessionQuery } from './sessionQuery'
import { clearTokens, setTokens } from './tokens'

const driver = makeSession({ permissions: ['driver.use'] })
beforeEach(() => { setTokens({ access: 'a', refresh: 'r' }) })
afterEach(() => { vi.unstubAllGlobals(); clearTokens(); window.sessionStorage.clear() })

describe('водитель без связи', () => {
  it('открывается по последней сессии', async () => {
    saveDriverSession(driver)
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))))
    await expect(sessionQuery.queryFn()).resolves.toEqual(driver)
  })
  it('офисная сессия на устройстве не сохраняется', async () => {
    saveDriverSession(driver)
    saveDriverSession(makeSession({ permissions: ['orders.view'] }))
    expect(savedDriverSession()).toBeNull()
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))))
    await expect(sessionQuery.queryFn()).rejects.toMatchObject({ status: 0 })
  })
})

it('сегодня - по часам пользователя, а не по UTC', () => {
  expect(localDate(0, new Date(2026, 0, 1, 0, 30))).toBe('2026-01-01')
  expect(localDate(-1, new Date(2026, 0, 1, 0, 30))).toBe('2025-12-31')
})
