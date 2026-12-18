import { describe, expect, it, vi } from 'vitest'
import { setLanguage } from './index'
import kk from './kk.json'
import ru from './ru.json'
import kkRaw from './kk.json?raw'
import ruRaw from './ru.json?raw'

type Tree = { [key: string]: string | Tree }

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((acc, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof value === 'string' ? { ...acc, [path]: value } : { ...acc, ...flatten(value, path) }
  }, {})
}

/** Повторы ключей внутри одного объекта JSON: при разборе выигрывает последний, и текст молча пропадает. */
function duplicateKeys(raw: string): string[] {
  const dups: string[] = []
  const stack: Set<string>[] = []
  // строки целиком (в значениях бывают «{{count}}»), ключ - строка с двоеточием после неё
  const re = /"((?:[^"\\]|\\.)*)"(\s*:)?|[{}]/g
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    if (m[0] === '{') stack.push(new Set())
    else if (m[0] === '}') stack.pop()
    else if (m[2]) {
      const top = stack[stack.length - 1]
      const key = m[1] ?? ''
      if (top?.has(key)) dups.push(key)
      top?.add(key)
    }
  }
  return dups
}

describe('i18n', () => {
  it('в файлах текстов нет повторяющихся ключей', () => {
    expect(duplicateKeys(ruRaw)).toEqual([])
    expect(duplicateKeys(kkRaw)).toEqual([])
  })

  const ruFlat = flatten(ru)
  const kkFlat = flatten(kk)

  it('ru и kk содержат ровно одинаковый набор ключей', () => {
    expect(Object.keys(kkFlat).sort()).toEqual(Object.keys(ruFlat).sort())
  })

  it('нет пустых значений', () => {
    for (const [key, value] of [...Object.entries(ruFlat), ...Object.entries(kkFlat)]) {
      expect(value.trim(), key).not.toBe('')
    }
  })

  it('плейсхолдеры совпадают в обоих языках', () => {
    const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort()
    for (const key of Object.keys(ruFlat)) expect(vars(kkFlat[key] ?? ''), key).toEqual(vars(ruFlat[key] ?? ''))
  })

  it('при смене языка обновляется <html lang>', async () => {
    setLanguage('kk')
    await vi.waitFor(() => {
      expect(document.documentElement.lang).toBe('kk')
    })
    setLanguage('ru')
    await vi.waitFor(() => {
      expect(document.documentElement.lang).toBe('ru')
    })
  })
})
