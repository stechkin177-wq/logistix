import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

/**
 * «Быстрое создание» открывает страницу с ?new=1: окно создания должно открыться само.
 * Возвращает, было ли это при заходе на страницу (читается один раз), и убирает параметр из адреса.
 */
export function useNewFromUrl(): boolean {
  const [params, setParams] = useSearchParams()
  const [initial] = useState(() => params.get('new') === '1')
  useEffect(() => {
    if (!initial) return
    setParams((prev) => { const next = new URLSearchParams(prev); next.delete('new'); return next }, { replace: true })
  }, [initial, setParams])
  return initial
}
