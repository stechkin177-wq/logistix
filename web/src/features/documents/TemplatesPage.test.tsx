import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTemplate, makeTemplateDetail } from '../../test/documents'
import { loggedIn, type MockRoutes } from '../../test/harness'
import { ALL_PERMISSIONS } from '../../test/permissions'
import { renderApp } from '../../test/renderApp'

const list = (templates = [makeTemplate()]): MockRoutes[number] => ['GET', '/api/documents/templates/', { body: templates }]
const URL_ = '/settings/document-templates'
const without = (code: string) => ({ session: { permissions: ALL_PERMISSIONS.filter((p) => p !== code) } })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Шаблоны документов: список', () => {
  it('выводит название, вид, язык и бейдж «по умолчанию»; загрузки DOCX нет', async () => {
    loggedIn([list([makeTemplate(), makeTemplate({ id: 2, kind: 'act', name: 'Акт без печати', language: 'kk', is_active: false })])])
    renderApp(URL_)
    const table = await screen.findByRole('table')
    const first = (await within(table).findByRole('link', { name: 'Договор' })).closest('tr')!
    expect(first).toHaveTextContent('по умолчанию')
    expect(first).toHaveTextContent('Русский')
    const second = within(table).getByRole('link', { name: 'Акт без печати' }).closest('tr')!
    expect(second).toHaveTextContent('Акт')
    expect(second).toHaveTextContent('Қазақша')
    expect(second).not.toHaveTextContent('по умолчанию')
    expect(within(first).getByRole('link', { name: 'Договор' })).toHaveAttribute('href', '/settings/document-templates/1')
    expect(screen.queryByText(/Загрузить новую версию/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Файл новой версии/)).not.toBeInTheDocument()
  })

  it('«Новый шаблон»: вид, язык, название -> POST templates/ и переход в редактор', async () => {
    const created = makeTemplateDetail({ id: 9, kind: 'cmr', name: 'CMR для Турции', language: 'kk' })
    const m = loggedIn([
      list(),
      ['POST', '/api/documents/templates/', { status: 201, body: created }],
      ['GET', '/api/documents/templates/9/', { body: created }],
      ['GET', /^\/api\/documents\/templates\/placeholders\//, { body: { groups: [], tables: [] } }],
      ['POST', '/api/documents/templates/9/preview/', { body: { html: '<p>x</p>', missing: [] } }],
      ['POST', '/api/documents/templates/checklist/', { body: { items: [], ok_count: 0, total: 0 } }],
      ['GET', '/api/documents/capabilities/', { body: { pdf_available: false } }],
    ])
    const { router } = renderApp(URL_)
    await userEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Вид документа'), 'cmr')
    expect(within(dialog).getByLabelText(/Название/)).toHaveValue('CMR')
    await userEvent.selectOptions(within(dialog).getByLabelText('Язык'), 'kk')
    await userEvent.clear(within(dialog).getByLabelText(/Название/))
    await userEvent.type(within(dialog).getByLabelText(/Название/), 'CMR для Турции')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Создать' }))
    await waitFor(() => { expect(router.state.location.pathname).toBe('/settings/document-templates/9') })
    expect(m.calls.find((c) => c.method === 'POST' && c.path === '/api/documents/templates/')?.body).toEqual({ kind: 'cmr', language: 'kk', name: 'CMR для Турции' })
    // редактор - отдельный чанк (lazy): под нагрузкой загружается дольше секунды
    expect(await screen.findByRole('heading', { name: 'CMR для Турции' }, { timeout: 8000 })).toBeInTheDocument()
  })

  it('пустое название не отправляется', async () => {
    const m = loggedIn([list()])
    renderApp(URL_)
    await userEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.clear(within(dialog).getByLabelText(/Название/))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Создать' }))
    expect(await within(dialog).findByText('Укажите название шаблона')).toBeInTheDocument()
    expect(m.calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('клик по строке открывает редактор', async () => {
    loggedIn([list(), ['GET', '/api/documents/templates/1/', { body: makeTemplateDetail({ id: 1, name: 'Договор' }) }]])
    const { router } = renderApp(URL_)
    await userEvent.click(await screen.findByText('Русский'))
    await waitFor(() => { expect(router.state.location.pathname).toBe('/settings/document-templates/1') })
  })

  it('удаление просит подтверждение и вызывает DELETE', async () => {
    const m = loggedIn([list(), ['DELETE', '/api/documents/templates/1/', { status: 204 }]])
    renderApp(URL_)
    await userEvent.click(await screen.findByRole('button', { name: 'Удалить шаблон: Договор' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }))
    await waitFor(() => { expect(m.count('DELETE', '/api/documents/templates/1/')).toBe(1) })
  })

  it('без documents.create «Новый шаблон» отключён, без documents.delete - удаление', async () => {
    loggedIn([list()], without('documents.create'))
    const first = renderApp(URL_)
    expect(await screen.findByRole('button', { name: 'Новый шаблон' })).toBeDisabled()
    first.unmount()
    vi.unstubAllGlobals()
    loggedIn([list()], without('documents.delete'))
    renderApp(URL_)
    expect(await screen.findByRole('button', { name: 'Удалить шаблон: Договор' })).toBeDisabled()
  })

  it('без documents.view страница недоступна', async () => {
    loggedIn([list()], without('documents.view'))
    renderApp(URL_)
    expect(await screen.findByText('Нет доступа')).toBeInTheDocument()
  })
})
