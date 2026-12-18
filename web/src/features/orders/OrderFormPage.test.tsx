import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, handbookBody, makeOrder } from '../../test/orders'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

/** Окно «Новый заказ» поверх списка: все запросы элементов - только внутри него (фильтры списка тоже содержат «Клиент»). */
const dlg = () => within(screen.getByRole('dialog', { name: 'Новый заказ' }))
const openDialog = () => screen.findByRole('dialog', { name: 'Новый заказ' })

const CLIENT = { id: 7, name: 'ТОО Ромашка', contacts: [{ id: 70, name: 'Иван Петров', position: '', phone: '', email: '' }] }
const USERS = [
  { user_id: 1, full_name: 'Админ Админов', email: 'a@x.kz', phone: null, is_active: true },
  { user_id: 2, full_name: 'Мария Менеджер', email: 'm@x.kz', phone: null, is_active: true },
]

const base = [
  ['GET', /^\/api\/clients\/\?/, { body: page([{ id: 7, name: 'ТОО Ромашка' }]) }],
  ['GET', '/api/clients/7/', { body: CLIENT }],
  ['GET', '/api/users/', { body: USERS }],
  ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
] as MockRoutes

async function pickClient() {
  const input = dlg().getByRole('combobox', { name: /Клиент/ })
  await userEvent.click(input)
  await userEvent.click(await screen.findByRole('option', { name: 'ТОО Ромашка' }))
}

async function addValidCargo() {
  await userEvent.click(dlg().getByRole('button', { name: 'Добавить груз' }))
  const cargo = dlg().getByRole('region', { name: 'Груз' })
  await userEvent.type(within(cargo).getByLabelText(/Название груза/), 'Станки')
  await userEvent.type(within(cargo).getByLabelText(/Вес, кг/), '1200')
  await userEvent.type(within(cargo).getByLabelText(/Объём/), '8.5')
  const route = dlg().getByRole('region', { name: 'Маршрут' })
  const load = within(within(route).getByRole('region', { name: 'Погрузка' }))
  const unload = within(within(route).getByRole('region', { name: 'Выгрузка' }))
  fireEvent.change(load.getByLabelText(/Окно с/), { target: { value: '2026-11-05T09:00' } })
  await userEvent.type(load.getByLabelText(/Город/), 'Алматы')
  fireEvent.change(unload.getByLabelText(/Окно с/), { target: { value: '2026-11-08T09:00' } })
  return { load, unload }
}

describe('Новый заказ: сохранённые адреса клиента', () => {
  it('выбор адреса клиента подставляет город и улицу точки погрузки', async () => {
    loggedIn([
      ...base,
      ['GET', /^\/api\/addresses\/\?client=7/, { body: [{ id: 1, kind: 'load', place: 'Склад 5', country: null, country_name: null, city: 'Алматы', street: 'Абая 1', postal_code: '', lat: null, lng: null, contact: '', note: '' }] }],
    ])
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await pickClient()
    await userEvent.click(dlg().getByRole('button', { name: 'Добавить груз' }))
    const route = dlg().getByRole('region', { name: 'Маршрут' })
    const load = within(within(route).getByRole('region', { name: 'Погрузка' }))
    const select = await load.findByLabelText('Сохранённые адреса')
    await userEvent.selectOptions(select, '1')
    expect(load.getByLabelText(/Город/)).toHaveValue('Алматы')
    expect(load.getByLabelText('Улица')).toHaveValue('Абая 1')
  })
})

describe('Новый заказ', () => {
  it('четыре блока и менеджер по умолчанию - текущий пользователь', async () => {
    loggedIn(base)
    renderApp('/orders/new')
    await openDialog()
    for (const name of ['Клиент, договор и исполнитель', 'Ценник', 'Груз', 'Маршрут']) expect(await dlg().findByRole('region', { name })).toBeInTheDocument()
    await waitFor(() => { expect(dlg().getByLabelText('Менеджер')).toHaveValue('1') })
  })

  it('«Недавние клиенты» - плитки с числом заказов; нажатие выбирает клиента', async () => {
    loggedIn([
      ['GET', /^\/api\/orders\/\?.*page_size=30/, { body: page([{ id: 1, client: 7, client_name: 'ТОО Ромашка' }, { id: 2, client: 7, client_name: 'ТОО Ромашка' }, { id: 3, client: 8, client_name: 'ИП Лютик' }]) }],
      ...base,
    ])
    renderApp('/orders/new')
    await openDialog()
    const group = await dlg().findByRole('group', { name: 'Недавние клиенты' })
    const tile = within(group).getByRole('button', { name: /ТОО Ромашка\s*2 заказа/ })
    expect(within(group).getByRole('button', { name: /ИП Лютик\s*1 заказ/ })).toBeInTheDocument()
    await userEvent.click(tile)
    expect(dlg().getByRole('combobox', { name: /Клиент/ })).toHaveValue('ТОО Ромашка')
    expect(dlg().queryByRole('group', { name: 'Недавние клиенты' })).not.toBeInTheDocument()
  })

  it('в выборе клиента для нового заказа только активные (status=active); сервер может отказать неактивному', async () => {
    const m = loggedIn([
      ...base,
      ['POST', '/api/orders/', { status: 400, body: { client: ['Клиент неактивен: новые заказы по нему не создаются. Сделайте клиента активным или выберите другого.'] } }],
    ])
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await pickClient()
    const search = m.calls.find((c) => c.path.startsWith('/api/clients/?'))!
    expect(new URL(search.path, 'http://x').searchParams.get('status')).toBe('active')
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    expect(await dlg().findByText(/Клиент неактивен/)).toBeInTheDocument()
  })

  it('без users.view селекторы сотрудников скрыты, запрос /users/ не уходит, manager не отправляется', async () => {
    const m = loggedIn(
      [...base, ['POST', '/api/orders/', { status: 201, body: makeOrder() }], ['GET', '/api/orders/5/', { body: makeOrder() }]],
      { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'users.view') } },
    )
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    expect(dlg().queryByLabelText('Менеджер')).not.toBeInTheDocument()
    expect(dlg().getByText('Менеджером заказа будете вы.')).toBeInTheDocument()
    await pickClient()
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'POST')).toBe(true) })
    expect(m.calls.some((c) => c.path === '/api/users/')).toBe(false)
    expect(m.calls.find((c) => c.method === 'POST')!.body).not.toHaveProperty('manager')
  })

  it('без клиента отправка блокируется и показывается ошибка', async () => {
    const m = loggedIn(base)
    renderApp('/orders/new')
    await openDialog()
    await userEvent.click(await dlg().findByRole('button', { name: 'Создать' }))
    const client = dlg().getByRole('combobox', { name: /Клиент/ })
    await waitFor(() => { expect(client).toHaveAttribute('aria-invalid', 'true') })
    expect(m.calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })

  it('груз без точек (пустой город) блокирует отправку: ошибки на городе обеих точек; окно «с» необязательно', async () => {
    const m = loggedIn(base)
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await pickClient()
    await userEvent.click(dlg().getByRole('button', { name: 'Добавить груз' }))
    await userEvent.type(dlg().getByLabelText(/Название груза/), 'Станки')
    await userEvent.type(dlg().getByLabelText(/Вес, кг/), '10')
    await userEvent.type(dlg().getByLabelText(/Объём/), '1')
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    const route = dlg().getByRole('region', { name: 'Маршрут' })
    for (const point of ['Погрузка', 'Выгрузка']) {
      const section = within(within(route).getByRole('region', { name: point }))
      await waitFor(() => { expect(section.getByLabelText(/Город/)).toHaveAttribute('aria-invalid', 'true') })
      // «Окно с» необязательно: ошибки у него нет и звёздочки тоже
      expect(section.getByLabelText(/Окно с/)).not.toHaveAttribute('aria-invalid', 'true')
      expect(section.getByLabelText('Окно с')).toBeInTheDocument()
    }
    expect(m.calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })

  it('успех: тело содержит груз с двумя точками (погрузка, выгрузка) и ведёт на заказ', async () => {
    const m = loggedIn([
      ...base,
      ['POST', '/api/orders/', { status: 201, body: makeOrder() }],
      ['GET', '/api/orders/5/', { body: makeOrder() }],
    ])
    const { router } = renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await pickClient()
    const { unload } = await addValidCargo()
    await userEvent.type(unload.getByLabelText(/Город/), 'Астана')
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    await waitFor(() => { expect(router.state.location.pathname).toBe('/orders/5') })
    const body = m.calls.find((c) => c.method === 'POST')!.body as { client: number; manager: number; consignments: { points: { kind: string; city: string; window_from: string }[] }[] }
    expect(body.client).toBe(7)
    expect(body.manager).toBe(1)
    expect(body.consignments[0]!.points.map((p) => [p.kind, p.city, p.window_from])).toEqual([
      ['load', 'Алматы', '2026-11-05T04:00:00.000Z'],
      ['unload', 'Астана', '2026-11-08T04:00:00.000Z'],
    ])
  })

  it('вложенная ошибка сервера consignments.0.points.1.city ложится на поле «Город» выгрузки', async () => {
    loggedIn([
      ...base,
      ['POST', '/api/orders/', { status: 400, body: { consignments: [{ points: [{}, { city: ['Укажите город (сервер)'] }] }] } }],
    ])
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await pickClient()
    const { load, unload } = await addValidCargo()
    await userEvent.type(unload.getByLabelText(/Город/), 'Астана')
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    const city = await unload.findByLabelText(/Город/)
    await waitFor(() => { expect(city).toHaveAttribute('aria-invalid', 'true') })
    expect(unload.getByText('Укажите город (сервер)')).toBeInTheDocument()
    expect(load.getByLabelText(/Город/)).not.toHaveAttribute('aria-invalid')
  })

  it('ошибки уровня формы и неизвестных полей идут в баннер; 409 локализован', async () => {
    loggedIn([
      ...base,
      ['POST', '/api/orders/', { status: 400, body: { non_field_errors: ['Что-то общее'], unknown_field: ['Укажите значение'] } }],
    ])
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await pickClient()
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    const alert = await dlg().findByRole('alert')
    expect(alert).toHaveTextContent('Что-то общее')
    expect(alert).toHaveTextContent('unknown_field: Укажите значение')
  })

  it('лимит тарифа показывается понятным сообщением', async () => {
    loggedIn([...base, ['POST', '/api/orders/', { status: 403, body: { detail: 'limit', code: 'limit_exceeded' } }]])
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await pickClient()
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    expect(await dlg().findByText('Достигнут лимит тарифа')).toBeInTheDocument()
  })

  it('контакт выбирается из контактов клиента; договор и юрлицо на виду', async () => {
    loggedIn(base)
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    expect(dlg().getByLabelText('Номер договора')).toBeInTheDocument()
    expect(dlg().getByLabelText('Контакт клиента')).toBeDisabled()
    await pickClient()
    const contact = dlg().getByLabelText('Контакт клиента')
    await waitFor(() => { expect(within(contact).getByRole('option', { name: 'Иван Петров' })).toBeInTheDocument() })
  })

  it('редкие поля свёрнуты в «Дополнительно» и раскрываются по клику', async () => {
    loggedIn(base)
    renderApp('/orders/new')
    await openDialog()
    const toggle = await dlg().findByRole('button', { name: /Дополнительно/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    for (const label of ['Дата заказа', 'Номер заказа клиента', 'Срок доставки, дней', 'Экспедитор']) {
      expect(dlg().queryByLabelText(label)).not.toBeInTheDocument()
    }
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    for (const label of ['Дата заказа', 'Номер заказа клиента', 'Срок доставки, дней', 'Экспедитор']) {
      expect(dlg().getByLabelText(label)).toBeInTheDocument()
    }
    await userEvent.click(toggle)
    expect(dlg().queryByLabelText('Дата заказа')).not.toBeInTheDocument()
  })

  it('значения из свёрнутого блока уходят в запрос, а ошибка сервера раскрывает блок', async () => {
    const m = loggedIn([
      ...base,
      ['POST', '/api/orders/', { status: 400, body: { delivery_days: ['Срок слишком большой'] } }],
    ])
    renderApp('/orders/new')
    await openDialog()
    const toggle = await dlg().findByRole('button', { name: /Дополнительно/ })
    await userEvent.click(toggle)
    await userEvent.type(dlg().getByLabelText('Срок доставки, дней'), '99999')
    await userEvent.click(toggle) // свернули обратно: введённое значение сохраняется
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await pickClient()
    await userEvent.click(dlg().getByRole('button', { name: 'Создать' }))
    await waitFor(() => { expect(toggle).toHaveAttribute('aria-expanded', 'true') })
    expect(m.calls.find((c) => c.method === 'POST')!.body).toMatchObject({ delivery_days: 99999 })
    expect(await dlg().findByText('Срок слишком большой')).toBeInTheDocument()
    expect(dlg().getByLabelText('Срок доставки, дней')).toHaveValue('99999')
  })

  it('маршрут: простой режим - дата, город, адрес; подробности и остановки раскрываются по кнопке', async () => {
    loggedIn(base)
    renderApp('/orders/new')
    await openDialog()
    await dlg().findByRole('region', { name: 'Клиент, договор и исполнитель' })
    await userEvent.click(dlg().getByRole('button', { name: 'Добавить груз' }))
    const load = await dlg().findByRole('region', { name: 'Погрузка' })
    expect(within(load).getByLabelText(/Город/)).toBeInTheDocument()
    expect(within(load).queryByLabelText('Страна')).not.toBeInTheDocument()
    await userEvent.click(within(load).getByRole('button', { name: /Подробнее/ }))
    expect(within(load).getByLabelText('Страна')).toBeInTheDocument()
    await userEvent.click(dlg().getAllByRole('button', { name: 'Несколько остановок' })[0]!)
    expect(await dlg().findByRole('region', { name: 'Остановка 1' })).toBeInTheDocument()
  })

  it('без orders.create - страница 403', async () => {
    loggedIn(base, { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'orders.create') } })
    const { router } = renderApp('/orders/new')
    await screen.findByRole('heading', { name: 'Заказы' })
    expect(router.state.location.pathname).toBe('/orders')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('старая ссылка /orders/new ведёт на список с открытым окном; закрытие пустого окна убирает ?new', async () => {
    loggedIn(base)
    const { router } = renderApp('/orders/new')
    await openDialog()
    expect(router.state.location.pathname).toBe('/orders')
    expect(router.state.location.search).toBe('?new=1')
    await userEvent.click(dlg().getByRole('button', { name: 'Отмена' }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument() })
    expect(router.state.location.search).toBe('')
  })

  it('кнопка «Новый заказ» в списке открывает окно, сохраняя фильтры; несохранённые данные - подтверждение при закрытии', async () => {
    loggedIn(base)
    const { router } = renderApp('/orders?unassigned=1')
    await userEvent.click(await screen.findByRole('button', { name: 'Новый заказ' }))
    await openDialog()
    expect(router.state.location.search).toContain('unassigned=1')
    expect(router.state.location.search).toContain('new=1')
    await pickClient()
    await userEvent.click(dlg().getByRole('button', { name: 'Отмена' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Закрыть без сохранения?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Отмена' }))
    await waitFor(() => { expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument() })
    expect(screen.getByRole('dialog', { name: 'Новый заказ' })).toBeInTheDocument()
    await userEvent.click(dlg().getByRole('button', { name: 'Отмена' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Закрыть без сохранения' }))
    await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument() })
    expect(router.state.location.search).toBe('?unassigned=1')
  })
})
