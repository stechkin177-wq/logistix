import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../shared/api/client'
import type { Session } from '../shared/api/types'
import { useSession } from '../shared/auth/useSession'
import { SESSION_KEY } from '../shared/auth/sessionQuery'
import { TableWidthsContext, type TableWidthsApi } from '../shared/ui/tableWidths'

type Widths = Record<string, Record<string, number>>

/** Ширины колонок списков: читаются из сессии, правятся мышью в заголовках и уходят на сервер. */
export function TableWidthsProvider({ children }: { children: ReactNode }) {
  const { session } = useSession()
  const qc = useQueryClient()
  const stored = session?.interface?.table_widths
  // локальный вариант живёт, пока правка не ушла на сервер; затем читается сохранённое из сессии
  const [local, setLocal] = useState<Widths | null>(null)
  const widths = useMemo<Widths>(() => local ?? stored ?? {}, [local, stored])
  const latest = useRef<Widths>(widths)
  useEffect(() => { latest.current = widths }, [widths])
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const save = useMutation({
    mutationFn: (body: Widths) => api.patch<{ table_widths: Widths }>('/profile/interface/', { table_widths: body }),
    onSuccess: (data) => {
      qc.setQueryData<Session>(SESSION_KEY, (old) => (old ? { ...old, interface: { ...old.interface, nav: old.interface?.nav ?? {}, table_widths: data.table_widths, table_hidden: old.interface?.table_hidden ?? {} } } : old))
      setLocal(null)
    },
  })
  const commit = useCallback((tableId: string, column: string, width: number | null) => {
    const table = Object.fromEntries(Object.entries(latest.current[tableId] ?? {}).filter(([key]) => key !== column))
    if (width !== null) table[column] = Math.round(width)
    const rest = Object.fromEntries(Object.entries(latest.current).filter(([key]) => key !== tableId))
    const next = Object.keys(table).length > 0 ? { ...rest, [tableId]: table } : rest
    latest.current = next
    setLocal(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { save.mutate(latest.current) }, 400)
  }, [save])
  useEffect(() => () => { clearTimeout(timer.current) }, [])
  const hiddenSaved = session?.interface?.table_hidden
  const saveHidden = useMutation({
    mutationFn: (body: Record<string, string[]>) => api.patch<{ table_hidden: Record<string, string[]> }>('/profile/interface/', { table_hidden: body }),
    onSuccess: (data) => {
      qc.setQueryData<Session>(SESSION_KEY, (old) => (old?.interface ? { ...old, interface: { ...old.interface, table_hidden: data.table_hidden } } : old))
    },
  })
  const setHidden = useCallback((tableId: string, columns: string[]) => {
    const rest = Object.fromEntries(Object.entries(hiddenSaved ?? {}).filter(([key]) => key !== tableId))
    const next = columns.length > 0 ? { ...rest, [tableId]: columns } : rest
    // сразу показываем в списке, затем сервер подтверждает
    qc.setQueryData<Session>(SESSION_KEY, (old) => (old?.interface ? { ...old, interface: { ...old.interface, table_hidden: next } } : old))
    saveHidden.mutate(next)
  }, [hiddenSaved, qc, saveHidden])
  const api_ = useMemo<TableWidthsApi>(
    () => ({ widths: (id) => widths[id] ?? {}, commit, hidden: (id) => hiddenSaved?.[id] ?? [], setHidden }),
    [widths, commit, hiddenSaved, setHidden],
  )
  return <TableWidthsContext.Provider value={api_}>{children}</TableWidthsContext.Provider>
}
