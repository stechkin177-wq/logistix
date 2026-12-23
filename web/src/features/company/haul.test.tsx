import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { CURRENCIES, handbookBody, makeOrder } from '../../test/orders'
import { renderApp } from '../../test/renderApp'
import { TRIP_STATUSES, makeTrip } from '../../test/trips'
import type { Trip } from '../trips/types'
import type { Activity } from './activity'
import { haulOf } from './haul'

const session = (activity: Activity) => ({ session: { company: { id: 10, name: 'Альфа', timezone: 'Asia/Almaty', language: 'ru', activity } } })
const OWN = makeTrip({ carrier: null, carrier_name: null, carrier_price: '0.00', vehicle: 3, vehicle_plate: '123ABC02', driver_name: 'Иванов Иван' })
const routes = (trip: Trip): MockRoutes => [
  ['GET', '/api/trips/90/', { body: trip }],
  ['GET', /^\/api\/trips\/\?/, { body: page([trip]) }],
  ['GET', '/api/orders/5/', { body: makeOrder() }],
  ['GET', /^\/api\/order-lines\//, { body: page([]) }],
  ['PATCH', '/api/trips/90/', { body: trip }],
  ['GET', '/api/handbooks/?code=trip_status', { body: handbookBody('trip_status', TRIP_STATUSES) }],
  ['GET', '/api/handbooks/?code=currency', { body: handbookBody('currency', CURRENCIES) }],
]

describe('Своя машина и наёмная', () => {
  it('вид рейса: перевозчик - наёмная, иначе своя; пустой рейс решает тип компании', () => {
    expect(haulOf({ carrier: 6, vehicle: 3 }, 'carrier')).toBe('hired')
    expect(haulOf({ vehicle: 3 }, 'forwarder')).toBe('own')
    expect(haulOf({}, 'carrier')).toBe('own')
    expect(haulOf({ vehicle_plate: '1' }, 'forwarder')).toBe('hired')
    expect(haulOf({}, 'forwarder_carrier')).toBeNull()
  })

  it('перевозчик: в рейсе машина и водитель, полей перевозчика нет', async () => {
    const m = loggedIn(routes(OWN), session('carrier'))
    renderApp('/trips/90')
    expect(await screen.findByText('123ABC02')).toBeInTheDocument()
    expect(await screen.findByLabelText('Телефон водителя')).toBeInTheDocument()
    for (const name of ['Перевозчик', 'К оплате перевозчику', 'Контакт перевозчика', 'Без перевозчика']) expect(screen.queryByText(name)).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Кто везёт' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    await waitFor(() => { expect(m.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ carrier: null, carrier_price: '0.00', own_transport: true }) })
  })

  it('смешанная: переключение вида меняет поля и возвращает введённое', async () => {
    loggedIn(routes(makeTrip({ carrier_price: '700.00' })), session('forwarder_carrier'))
    renderApp('/trips/90')
    const kind = await screen.findByRole('group', { name: 'Кто везёт' })
    expect(screen.getByLabelText('К оплате перевозчику')).toHaveValue('700.00')
    await userEvent.click(within(kind).getByRole('button', { name: 'Своя машина' }))
    expect(screen.queryByLabelText('К оплате перевозчику')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Цена рейса')).not.toBeInTheDocument()
    await userEvent.click(within(kind).getByRole('button', { name: 'Наёмная' }))
    expect(screen.getByLabelText('К оплате перевозчику')).toHaveValue('700.00')
  })

  it('экспедитор: в рейсе перевозчик и его цена, выбора вида нет', async () => {
    loggedIn(routes(makeTrip()), session('forwarder'))
    renderApp('/trips/90')
    expect(await screen.findByLabelText('К оплате перевозчику')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Кто везёт' })).not.toBeInTheDocument()
  })

  it('заказ: у своей машины ссылка на деньги рейса и честная пометка под прибылью', async () => {
    loggedIn(routes(OWN), session('forwarder_carrier'))
    renderApp('/orders/5?tab=finance')
    const card = await screen.findByTestId('order-money')
    expect(await within(card).findByText('Своя машина')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Расходы и зарплата' })).toHaveAttribute('href', '/trips/90?tab=finance')
    expect(within(card).getByText(/сюда ещё не входят/)).toBeInTheDocument()
  })
})
