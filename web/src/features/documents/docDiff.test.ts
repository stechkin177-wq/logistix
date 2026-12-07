import { describe, expect, it } from 'vitest'
import { diffStat, lineDiff } from './docDiff'

describe('docDiff', () => {
  it('отмечает добавленные и удалённые строки', () => {
    const lines = lineDiff('a\nb\nc', 'a\nx\nc')
    expect(lines.map((l) => l.kind)).toEqual(['same', 'del', 'add', 'same'])
    expect(diffStat(lines)).toEqual({ added: 1, removed: 1 })
  })
  it('одинаковый текст - без изменений', () => {
    expect(diffStat(lineDiff('a\nb', 'a\nb'))).toEqual({ added: 0, removed: 0 })
  })
})
