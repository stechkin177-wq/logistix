import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { Settings, Truck } from './icons'
import { Tabs } from './Tabs'

const TABS = ['Обзор', 'Ремонты', 'Осмотры', 'Шины', 'Склад', 'Поставщики'].map((label) => ({ key: label, label, icon: Truck }))
const phone = () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
}
const view = (active: string, onChange = vi.fn(), withAction = false) => {
  render(<MemoryRouter><Tabs label="Разделы" tabs={TABS} active={active} onChange={onChange} actions={withAction ? [{ key: 's', label: 'Настройки', icon: Settings, to: '/s' }] : []} /></MemoryRouter>)
  return onChange
}

describe('Единая панель вкладок', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('телефон: пять мест, остальное под «Ещё», выбор из меню работает', async () => {
    phone()
    const onChange = view('Обзор')
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Обзор', 'Ремонты', 'Осмотры', 'Шины'])
    await userEvent.click(screen.getByRole('button', { name: 'Ещё' }))
    expect(screen.getAllByRole('menuitem').map((x) => x.textContent)).toEqual(['Склад', 'Поставщики'])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Склад' }))
    expect(onChange).toHaveBeenCalledWith('Склад')
  })

  it('телефон: открытая вкладка всегда видна, кнопка раздела занимает одно место', () => {
    phone()
    view('Поставщики', undefined, true)
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Обзор', 'Ремонты', 'Поставщики'])
    expect(screen.getByRole('link', { name: 'Настройки' })).toHaveAttribute('href', '/s')
  })
})
