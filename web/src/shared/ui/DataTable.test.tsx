import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { DataTable, type Column } from './DataTable'
import { TableWidthsContext } from './tableWidths'

interface Row { id: number; name: string }
const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Название', sortKey: 'name', cell: (r) => r.name },
  { key: 'plain', header: 'Без сортировки', cell: () => 'x' },
]

function setup(props: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) {
  return render(
    <I18nextProvider i18n={i18n}>
      <DataTable caption="Тест" columns={COLUMNS} rows={[{ id: 1, name: 'Альфа' }]} rowKey={(r) => r.id} {...props} />
    </I18nextProvider>,
  )
}

describe('DataTable', () => {
  it('строки', () => {
    setup()
    expect(screen.getByText('Альфа')).toBeInTheDocument()
  })
  it('загрузка', () => {
    setup({ rows: undefined, loading: true })
    expect(screen.getByText('Загрузка данных')).toBeInTheDocument()
  })
  it('пусто: показывает переданное состояние', () => {
    setup({ rows: [], empty: <p>Пусто, добавьте</p> })
    expect(screen.getByText('Пусто, добавьте')).toBeInTheDocument()
    expect(screen.queryByText('Альфа')).not.toBeInTheDocument()
  })
  it('ошибка с повтором', async () => {
    const retry = vi.fn()
    setup({ rows: undefined, error: 'Сломалось', onRetry: retry })
    expect(screen.getByRole('alert')).toHaveTextContent('Сломалось')
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }))
    expect(retry).toHaveBeenCalled()
  })
  it('сортировка: asc, затем desc; несортируемые колонки без кнопки', async () => {
    const onChange = vi.fn()
    const { rerender } = setup({ ordering: 'created_at', onOrderingChange: onChange })
    expect(screen.queryByRole('button', { name: /Без сортировки/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сортировать по: Название' }))
    expect(onChange).toHaveBeenLastCalledWith('name')
    rerender(
      <I18nextProvider i18n={i18n}>
        <DataTable caption="Тест" columns={COLUMNS} rows={[]} rowKey={(r) => r.id} ordering="name" onOrderingChange={onChange} />
      </I18nextProvider>,
    )
    expect(screen.getByRole('columnheader', { name: /Название/ })).toHaveAttribute('aria-sort', 'ascending')
    await userEvent.click(screen.getByRole('button', { name: 'Сортировать по: Название' }))
    expect(onChange).toHaveBeenLastCalledWith('-name')
  })
})

describe('DataTable: ширина колонок', () => {
  const renderResizable = (widths: Record<string, number>, commit = vi.fn()) =>
    render(
      <I18nextProvider i18n={i18n}>
        <TableWidthsContext.Provider value={{ widths: () => widths, commit }}>
          <DataTable caption="Тест" tableId="orders" columns={COLUMNS} rows={[{ id: 1, name: 'Альфа' }]} rowKey={(r) => r.id} />
        </TableWidthsContext.Provider>
      </I18nextProvider>,
    )

  it('применяет сохранённую ширину, стрелки меняют её, двойной щелчок сбрасывает', async () => {
    Element.prototype.setPointerCapture = vi.fn()
    const commit = vi.fn()
    renderResizable({ plain: 200 }, commit)
    expect(screen.getByRole('columnheader', { name: 'Без сортировки' })).toHaveStyle({ width: '200px' })
    const handle = screen.getByRole('separator', { name: /Без сортировки/ })
    handle.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(commit).toHaveBeenCalledWith('orders', 'plain', 216)
    await userEvent.dblClick(handle)
    expect(commit).toHaveBeenCalledWith('orders', 'plain', null)
  })

  it('без tableId ручек нет', () => {
    setup()
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })
})

describe('DataTable: скрытые колонки', () => {
  const renderHidden = (hidden: string[], tableId = 'orders') =>
    render(
      <I18nextProvider i18n={i18n}>
        <TableWidthsContext.Provider value={{ widths: () => ({}), commit: vi.fn(), hidden: () => hidden }}>
          <DataTable caption="Тест" tableId={tableId} columns={COLUMNS} rows={[{ id: 1, name: 'Альфа' }]} rowKey={(r) => r.id} />
        </TableWidthsContext.Provider>
      </I18nextProvider>,
    )

  it('скрытая колонка не показывается ни в заголовке, ни в строках', () => {
    renderHidden(['plain'])
    expect(screen.queryByRole('columnheader', { name: 'Без сортировки' })).not.toBeInTheDocument()
    expect(screen.queryByText('x')).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Название/ })).toBeInTheDocument()
  })

  it('если скрыты все колонки, список не пустеет', () => {
    renderHidden(['name', 'plain'])
    expect(screen.getByRole('columnheader', { name: /Название/ })).toBeInTheDocument()
  })
})
