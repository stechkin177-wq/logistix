import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeIssued } from '../../test/documents'
import { page } from '../../test/fixtures'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'
import { pdfMaker } from './pdf'
import { printer } from './print'

const caps = (pdf: boolean): MockRoutes[number] => ['GET', '/api/documents/capabilities/', { body: { pdf_available: pdf } }]
const issuedList = (rows = [makeIssued()]): MockRoutes[number] => ['GET', /^\/api\/documents\/issued\/\?/, { body: page(rows) }]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Журнал документов', () => {
  const htmlDoc = makeIssued({ format: 'html', party: 'ТОО Ромашка', template_name: 'Акт с печатью' })
  const pageRoute: MockRoutes[number] = ['GET', '/api/documents/issued/1/download/?format=html', { body: '<p>Акт АКТ-2026-00001</p>', headers: { 'Content-Type': 'text/html' } }]
  const open = async (name = /^Открыть: Акт/) => {
    await userEvent.click(await screen.findByRole('button', { name }))
    return screen.findByRole('dialog')
  }

  it('в строке только дата, вид и клиент; остальное - в окне просмотра', async () => {
    loggedIn([issuedList([htmlDoc]), caps(false), pageRoute])
    renderApp('/documents')
    const table = await screen.findByRole('table')
    const row = (await within(table).findByText('ТОО Ромашка')).closest('tr')!
    expect(within(row).getByText('Акт')).toBeInTheDocument()
    expect(within(row).queryByText('АКТ-2026-00001')).not.toBeInTheDocument()
    expect(within(row).queryByText('Админ Админов')).not.toBeInTheDocument()
    const dialog = await open()
    expect(within(dialog).getByText('АКТ-2026-00001')).toBeInTheDocument()
    expect(within(dialog).getByText('Админ Админов')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'СЧ-2026-00003' })).toHaveAttribute('href', '/finance/invoices/3')
    expect(within(dialog).getByText('Акт с печатью')).toBeInTheDocument()
  })

  it('открытие показывает содержимое и ничего не печатает и не скачивает; печать - по значку', async () => {
    const print = vi.spyOn(printer, 'print').mockImplementation(() => undefined)
    const make = vi.spyOn(pdfMaker, 'make')
    loggedIn([issuedList([htmlDoc]), caps(false), pageRoute])
    renderApp('/documents')
    const dialog = await open()
    const frame = await within(dialog).findByTitle('Акт АКТ-2026-00001')
    expect(frame.getAttribute('srcdoc')).toContain('Акт АКТ-2026-00001')
    expect(print).not.toHaveBeenCalled()
    expect(make).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Печать' }))
    await waitFor(() => { expect(print).toHaveBeenCalledTimes(1) })
    expect(print.mock.calls[0]![0].document.body.textContent).toContain('Акт АКТ-2026-00001')
  })

  it('«Скачать» без серверного PDF сохраняет файл, а не открывает печать', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const print = vi.spyOn(printer, 'print').mockImplementation(() => undefined)
    const make = vi.spyOn(pdfMaker, 'make').mockResolvedValue(new Blob(['pdf']))
    loggedIn([issuedList([htmlDoc]), caps(false), pageRoute])
    renderApp('/documents')
    const dialog = await open()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Скачать' }))
    await waitFor(() => { expect(click).toHaveBeenCalledTimes(1) })
    expect(make).toHaveBeenCalledTimes(1)
    expect(print).not.toHaveBeenCalled()
  })

  it('прежний DOCX без серверного PDF: просмотра нет, «Скачать» отдаёт DOCX', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const m = loggedIn([
      issuedList(), caps(false),
      ['GET', /^\/api\/documents\/issued\/1\/download\//, { body: 'x', headers: { 'Content-Disposition': 'attachment; filename="act.docx"' } }],
    ])
    renderApp('/documents')
    const dialog = await open()
    expect(await within(dialog).findByText(/сохранён в формате Word/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Печать' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Скачать' }))
    await waitFor(() => { expect(m.calls.some((c) => c.path === '/api/documents/issued/1/download/?format=docx')).toBe(true) })
  })

  it('серверный PDF скачивается, а при его сбое файл собирается в браузере', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const make = vi.spyOn(pdfMaker, 'make').mockResolvedValue(new Blob(['pdf']))
    let down = false
    loggedIn([
      issuedList([htmlDoc]), caps(true), pageRoute,
      ['GET', '/api/documents/issued/1/download/?format=pdf', () => (down
        ? { status: 503, body: { detail: '', code: 'pdf_unavailable' } }
        : { body: 'pdf', headers: { 'Content-Disposition': 'attachment; filename="act.pdf"' } })],
    ])
    renderApp('/documents')
    const dialog = await open()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Скачать' }))
    await waitFor(() => { expect(click).toHaveBeenCalledTimes(1) })
    expect(make).not.toHaveBeenCalled()
    down = true
    await userEvent.click(within(dialog).getByRole('button', { name: 'Скачать' }))
    await waitFor(() => { expect(make).toHaveBeenCalledTimes(1) })
  })

  it('корзина в строке: с подтверждением; без права documents.delete значка нет', async () => {
    const m = loggedIn([issuedList([htmlDoc]), caps(false), ['DELETE', '/api/documents/issued/1/', { status: 204 }]])
    const first = renderApp('/documents')
    await userEvent.click(await screen.findByRole('button', { name: 'В корзину: Акт АКТ-2026-00001' }))
    const confirm = await screen.findByRole('alertdialog')
    expect(m.calls.some((c) => c.method === 'DELETE')).toBe(false)
    await userEvent.click(within(confirm).getByRole('button', { name: 'В корзину' }))
    await waitFor(() => { expect(m.calls.some((c) => c.method === 'DELETE' && c.path === '/api/documents/issued/1/')).toBe(true) })
    first.unmount()
    vi.unstubAllGlobals()
    loggedIn([issuedList([htmlDoc]), caps(false)], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'documents.delete') } })
    renderApp('/documents')
    await screen.findByRole('button', { name: /^Открыть: Акт/ })
    expect(screen.queryByRole('button', { name: /^В корзину/ })).not.toBeInTheDocument()
  })

  it('фильтры уходят в запрос и хранятся в адресе', async () => {
    const m = loggedIn([issuedList(), caps(true)])
    renderApp('/documents?kind=act&date_from=2026-11-01&date_to=2026-11-30&search=АКТ')
    await screen.findByText('ТОО Ромашка')
    const call = m.calls.find((c) => c.path.startsWith('/api/documents/issued/?'))!
    const params = new URL(call.path, 'http://x').searchParams
    expect(params.get('kind')).toBe('act')
    expect(params.get('date_from')).toBe('2026-11-01')
    expect(params.get('date_to')).toBe('2026-11-30')
    expect(params.get('search')).toBe('АКТ')
  })

  it('смена вида записывается в адрес', async () => {
    loggedIn([issuedList(), caps(true)])
    const { router } = renderApp('/documents')
    await userEvent.selectOptions(await screen.findByLabelText('Вид'), 'cmr')
    await waitFor(() => { expect(router.state.location.search).toContain('kind=cmr') })
  })
})

describe('Письмо на бланке', () => {
  const open = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Письмо на бланке' }))
    return screen.findByRole('dialog')
  }
  const fill = async (dialog: HTMLElement, body = 'Текст') => {
    await userEvent.type(within(dialog).getByLabelText(/^Адресат/), 'ТОО Ромашка')
    await userEvent.type(within(dialog).getByLabelText(/^Тема/), 'Уведомление')
    const area = within(dialog).getByLabelText(/^Текст письма/)
    await userEvent.click(area)
    await userEvent.paste(body)
  }

  it('отправляет letter и показывает диалог «Документ выдан»', async () => {
    const m = loggedIn([
      issuedList(), caps(true),
      ['POST', '/api/documents/issued/', { status: 201, body: makeIssued({ id: 9, kind: 'letter', number: 'ПИС-1', invoice: null, client: null }) }],
    ])
    renderApp('/documents')
    const dialog = await open()
    await fill(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Выдать письмо' }))
    await waitFor(() => {
      expect(m.calls.find((c) => c.method === 'POST')?.body).toEqual({
        kind: 'letter', letter: { recipient: 'ТОО Ромашка', subject: 'Уведомление', body: 'Текст' },
      })
    })
    expect(await screen.findByText('Документ ПИС-1 выдан')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Скачать' })).toBeInTheDocument()
  })

  it('пустые тема и текст блокируют отправку', async () => {
    const m = loggedIn([issuedList(), caps(true)])
    renderApp('/documents')
    const dialog = await open()
    await userEvent.type(within(dialog).getByLabelText(/^Адресат/), 'ТОО')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Выдать письмо' }))
    expect(await within(dialog).findAllByText('Обязательное поле')).toHaveLength(2)
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('текст длиннее 20 000 символов показывает ошибку и не отправляется', async () => {
    const m = loggedIn([issuedList(), caps(true)])
    renderApp('/documents')
    const dialog = await open()
    await fill(dialog, 'я'.repeat(20001))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Выдать письмо' }))
    expect(await within(dialog).findByText('Не длиннее 20000 символов')).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('ошибка template_missing показана переводом', async () => {
    loggedIn([
      issuedList(), caps(true),
      ['POST', '/api/documents/issued/', { status: 400, body: { detail: 'raw', code: 'template_missing' } }],
    ])
    renderApp('/documents')
    const dialog = await open()
    await fill(dialog)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Выдать письмо' }))
    expect(await within(dialog).findByText(/нет шаблона по умолчанию/)).toBeInTheDocument()
  })

  it('без documents.create кнопка письма отключена', async () => {
    loggedIn([issuedList(), caps(true)], { session: { permissions: ALL_PERMISSIONS.filter((p) => p !== 'documents.create') } })
    renderApp('/documents')
    expect(await screen.findByRole('button', { name: 'Письмо на бланке' })).toBeDisabled()
  })
})
