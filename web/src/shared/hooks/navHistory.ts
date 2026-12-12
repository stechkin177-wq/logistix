import { useEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router'

interface Entry { key: string; path: string }

let stack: Entry[] = []
let index = -1

/** Запоминает переходы внутри сайта (без обращения к history API браузера). Вызывается один раз в каркасе. */
export function recordLocation(key: string, path: string, type: 'PUSH' | 'POP' | 'REPLACE'): void {
  if (type === 'POP') {
    const i = stack.findIndex((e) => e.key === key)
    if (i >= 0) { index = i; return }
    stack = [{ key, path }]
    index = 0
    return
  }
  if (type === 'PUSH' || index < 0) {
    stack = stack.slice(0, index + 1)
    stack.push({ key, path })
    index = stack.length - 1
    return
  }
  stack[index] = { key, path }
}

/** Сколько шагов назад до ближайшей страницы с другим адресом (смена вкладки ?tab= не считается); null - своей истории нет. */
export function stepsBack(currentPath: string): number | null {
  for (let i = index - 1; i >= 0; i--) {
    if (stack[i]?.path !== currentPath) return index - i
  }
  return null
}

export function useTrackHistory(): void {
  const { key, pathname } = useLocation()
  const type = useNavigationType()
  useEffect(() => { recordLocation(key, pathname, type) }, [key, pathname, type])
}
