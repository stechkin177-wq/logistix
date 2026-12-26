import { useRef, useState, type ReactNode } from 'react'
import { useIsMobile } from '../hooks/useIsMobile'
import { useTranslation } from 'react-i18next'
import { Banner } from './Banner'
import { Button } from './Button'
import { SelectBox } from './SelectBox'
import { Spinner } from './Spinner'
import { MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, useTableWidthsApi } from './tableWidths'

export interface Column<T> {
  key: string
  header: ReactNode
  /** Текст заголовка для aria-label кнопки сортировки (если header не строка). */
  headerLabel?: string
  cell: (row: T) => ReactNode
  /** Значение параметра ordering API; без него колонка не сортируется. */
  sortKey?: string
  className?: string
  align?: 'left' | 'right'
  /** Подпись значения в карточке на телефоне; пустая строка скрывает подпись. */
  mobileLabel?: string
  /** На телефоне колонка не показывается в карточке списка (остальное - в самой записи). */
  hideOnMobile?: boolean
}

interface Props<T> {
  columns: Column<T>[]
  rows: T[] | undefined
  rowKey: (row: T) => string | number
  loading?: boolean
  /** Уже переведённый текст ошибки загрузки. */
  error?: string
  onRetry?: () => void
  /** Что показать при пустом списке (EmptyState с CTA). */
  empty?: ReactNode
  /** Текущее значение ordering ("name" / "-name"). */
  ordering?: string
  onOrderingChange?: (ordering: string) => void
  caption: string
  /** Таблица внутри Card: без собственной рамки, скругления и тени. */
  bare?: boolean
  /** Колонки сжимаются под ширину карточки (заголовки переносятся по словам), а не уходят в прокрутку. */
  fit?: boolean
  /** Клик по строке (вне ссылок, кнопок и полей) открывает запись. Клавиатурный путь - ссылка или кнопка в самой строке. */
  onRowClick?: (row: T) => void
  /** Короткая строка записи на телефоне (вместо карточки «подпись: значение»); на компьютере не используется. */
  mobileRow?: (row: T) => ReactNode
  /** Код списка: ширину колонок можно тянуть за границу в заголовке, она запоминается у сотрудника. */
  tableId?: string
  /** Доп. классы строки (например, подсветка выбранных). */
  rowClassName?: (row: T) => string
}

/** Плотная таблица: горизонтальный скролл, состояния loading/error/empty, сортировка через ordering API. */
export function DataTable<T>({
  columns: allColumns, rows, rowKey, loading, error, onRetry, empty, ordering, onOrderingChange, caption, bare = false, fit = false, onRowClick, mobileRow, tableId, rowClassName,
}: Props<T>) {
  const isMobile = useIsMobile()
  const widthsApi = useTableWidthsApi()
  const saved = tableId && widthsApi ? widthsApi.widths(tableId) : undefined
  // колонки, скрытые сотрудником в «Настроить интерфейс»; последнюю колонку не прячем
  const hiddenKeys = tableId && widthsApi?.hidden ? widthsApi.hidden(tableId) : []
  const shown = hiddenKeys.length > 0 ? allColumns.filter((c) => !hiddenKeys.includes(c.key)) : allColumns
  const columns = shown.length > 0 ? shown : allColumns
  // ширина колонки во время перетаскивания (до отпускания кнопки)
  const [drag, setDrag] = useState<{ key: string; width: number } | null>(null)
  const dragStart = useRef<{ x: number; width: number } | null>(null)
  const widthOf = (key: string): number | undefined => (drag?.key === key ? drag.width : saved?.[key])
  const clamp = (w: number) => Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(w)))
  const commit = (key: string, width: number | null) => { if (tableId) widthsApi?.commit(tableId, key, width) }
  const { t } = useTranslation()

  const toggle = (sortKey: string) => {
    onOrderingChange?.(ordering === sortKey ? `-${sortKey}` : sortKey)
  }

  let body: ReactNode = null
  if (error) {
    body = (
      <div className="space-y-2 p-3">
        <Banner kind="error">{error}</Banner>
        {onRetry ? <Button onClick={onRetry}>{t('table.retry')}</Button> : null}
      </div>
    )
  } else if (loading && !rows) {
    body = (
      <div className="p-4">
        <Spinner label={t('table.loading')} />
      </div>
    )
  } else if (rows && rows.length === 0) {
    body = <div>{empty}</div>
  }

  return (
    <div className={`relative overflow-hidden ${bare ? '' : 'rounded-card border border-line bg-surface shadow-card'}`}>
      {onOrderingChange && columns.some((c) => c.sortKey !== undefined) ? (
        // на телефоне заголовков столбцов нет: сортировка выбирается списком
        <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-3 py-2 md:hidden">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted">
            <span className="shrink-0">{t('table.sortLabel')}</span>
            <SelectBox className="min-w-0 flex-1">
              <select
                aria-label={t('table.sortLabel')}
                value={ordering ?? ''}
                onChange={(event) => { onOrderingChange(event.target.value) }}
                className="h-9 max-md:h-10 w-full appearance-none rounded-control border border-line bg-surface pl-2 pr-8 text-sm text-ink"
              >
                {ordering === undefined || !columns.some((c) => c.sortKey !== undefined && (ordering === c.sortKey || ordering === `-${c.sortKey}`)) ? <option value="">—</option> : null}
                {columns.flatMap((c) => c.sortKey === undefined ? [] : [
                  <option key={`${c.key}-a`} value={c.sortKey}>{`${c.headerLabel ?? (typeof c.header === 'string' ? c.header : c.key)} ↑`}</option>,
                  <option key={`${c.key}-d`} value={`-${c.sortKey}`}>{`${c.headerLabel ?? (typeof c.header === 'string' ? c.header : c.key)} ↓`}</option>,
                ])}
              </select>
            </SelectBox>
          </label>
        </div>
      ) : null}
      <div className="thin-scroll scroll-shadow-x overflow-x-auto">
        {/* на узком экране строки превращаются в карточки: подпись колонки берётся из data-label */}
        <table className={`w-full border-collapse text-left text-sm max-md:block ${fit ? '' : 'md:min-w-max'}`} aria-busy={loading ? true : undefined}>
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-surface-2 text-xs uppercase tracking-wide text-muted max-md:sr-only">
            <tr>
              {columns.map((column) => {
                const width = widthOf(column.key)
                const sorted =
                  column.sortKey === undefined
                    ? undefined
                    : ordering === column.sortKey
                      ? 'ascending'
                      : ordering === `-${column.sortKey}`
                        ? 'descending'
                        : 'none'
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={sorted}
                    // ручка ширины входит в содержимое ячейки: имя столбца задаём явно, чтобы оно не менялось
                    aria-label={tableId && column.sortKey === undefined ? (column.headerLabel ?? (typeof column.header === 'string' ? column.header : undefined)) : undefined}
                    style={width !== undefined ? { width, minWidth: width, maxWidth: width } : undefined}
                    className={`${tableId ? 'relative ' : ''}${fit ? 'px-2.5' : 'px-3'} h-10 py-2.5 align-middle font-semibold [overflow-wrap:normal] ${column.align === 'right' ? 'text-right' : ''} ${column.className ?? ''}`}
                  >
                    {column.sortKey !== undefined && onOrderingChange ? (
                      <button
                        type="button"
                        onClick={() => {
                          toggle(column.sortKey ?? '')
                        }}
                        aria-label={t('table.sortBy', {
                          column: column.headerLabel ?? (typeof column.header === 'string' ? column.header : column.key),
                        })}
                        className="-my-1.5 inline-flex items-center gap-1 py-1.5 [font:inherit] [letter-spacing:inherit] [text-transform:inherit] hover:underline"
                      >
                        {column.header}
                        <span aria-hidden="true">{sorted === 'ascending' ? '▲' : sorted === 'descending' ? '▼' : ''}</span>
                      </button>
                    ) : (
                      column.header
                    )}
                    {tableId ? (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        tabIndex={0}
                        aria-label={t('table.resizeColumn', { column: column.headerLabel ?? (typeof column.header === 'string' ? column.header : column.key) })}
                        title={t('table.resizeHint')}
                        data-resizing={drag?.key === column.key ? 'true' : undefined}
                        className="group absolute right-0 top-0 hidden h-full w-4 cursor-col-resize touch-none select-none items-center justify-center gap-[3px] outline-none md:flex"
                        onPointerDown={(event) => {
                          const cell = event.currentTarget.parentElement
                          if (!cell) return
                          event.preventDefault()
                          event.currentTarget.setPointerCapture(event.pointerId)
                          dragStart.current = { x: event.clientX, width: cell.getBoundingClientRect().width }
                          setDrag({ key: column.key, width: dragStart.current.width })
                        }}
                        onPointerMove={(event) => {
                          const start = dragStart.current
                          if (start) setDrag({ key: column.key, width: clamp(start.width + event.clientX - start.x) })
                        }}
                        onPointerUp={(event) => {
                          const start = dragStart.current
                          dragStart.current = null
                          if (start) commit(column.key, clamp(start.width + event.clientX - start.x))
                          setDrag(null)
                        }}
                        onDoubleClick={() => { commit(column.key, null) }}
                        onKeyDown={(event) => {
                          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                          event.preventDefault()
                          const cell = event.currentTarget.parentElement
                          const base = width ?? cell?.getBoundingClientRect().width ?? 120
                          commit(column.key, clamp(base + (event.key === 'ArrowRight' ? 16 : -16)))
                        }}
                      >
                        {/* двойной разделитель, как в TransPRO: при наведении темнеет, при перетаскивании - акцентный */}
                        <span aria-hidden="true" className="h-[36%] w-[3px] rounded-full bg-line transition-[height,background-color] duration-150 group-hover:bg-muted group-focus-visible:bg-brand-500 group-data-[resizing=true]:h-[80%] group-data-[resizing=true]:bg-brand-500" />
                        <span aria-hidden="true" className="h-[36%] w-[3px] rounded-full bg-line transition-[height,background-color] duration-150 group-hover:bg-muted group-focus-visible:bg-brand-500 group-data-[resizing=true]:h-[80%] group-data-[resizing=true]:bg-brand-500" />
                      </span>
                    ) : null}
                  </th>
                )
              })}
            </tr>
          </thead>
          {rows && rows.length > 0 && !error ? (
            <tbody className={`max-md:block ${loading ? 'opacity-60' : ''}`}>
              {rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  className={`group/row border-t border-line transition-colors hover:bg-surface-2 max-md:block max-md:px-3 max-md:py-1.5 ${onRowClick ? 'cursor-pointer' : ''} ${rowClassName?.(row) ?? ''}`}
                  onClick={onRowClick ? (event) => {
                    // клики по ссылкам, кнопкам и полям внутри строки работают как обычно
                    if ((event.target as HTMLElement).closest('a, button, input, select, textarea, label, summary, [role=button]')) return
                    onRowClick(row)
                  } : undefined}
                >
                  {mobileRow && isMobile ? <td className="block px-0 py-0.5 md:hidden">{mobileRow(row)}</td> : null}
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      data-label={column.mobileLabel ?? column.headerLabel ?? (typeof column.header === 'string' ? column.header : '')}
                      className={`${column.hideOnMobile || (mobileRow && isMobile) ? 'max-md:hidden ' : ''}${fit ? 'px-2.5' : 'px-3'} py-2.5 align-middle max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-3 max-md:px-0 max-md:py-0.5 max-md:text-right max-md:before:shrink-0 max-md:before:text-left max-md:before:text-xs max-md:before:text-muted max-md:before:content-[attr(data-label)] ${column.align === 'right' ? 'text-right' : ''} ${column.className ?? ''}`}
                    >
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ) : null}
        </table>
      </div>
      {body}
    </div>
  )
}
