import { describe, expect, it } from 'vitest'
import { browserLabel } from './userAgent'

describe('browserLabel', () => {
  it('распознаёт браузер и систему', () => {
    expect(browserLabel('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15')).toBe('Safari · Linux')
    expect(browserLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36')).toBe('Chrome · Windows 10/11')
    expect(browserLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toBe('Safari · iPhone')
  })
  it('пустая строка - пустая подпись', () => {
    expect(browserLabel('')).toBe('')
    expect(browserLabel(undefined)).toBe('')
  })
})
