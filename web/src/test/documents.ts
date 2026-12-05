import type {
  Checklist, DocTemplate, DocTemplateDetail, IssuedDocument, PlaceholderCatalog, Seal, TemplateVersion,
} from '../features/documents/types'

export function makeTemplate(over: Partial<DocTemplate> = {}): DocTemplate {
  return {
    id: 1, kind: 'contract', name: 'Договор', language: 'ru', is_active: true, versions_count: 1,
    updated_at: '2026-11-01T05:00:00Z',
    ...over,
  }
}

export const CMR_BODY =
  '<p style="text-align:center"><b>Данные для CMR к заказу {{order.number}}</b></p>'
  + '<table style="width:100%"><tr><td>1. Отправитель</td><td>{{company.name}}</td></tr></table>'

export function makeTemplateDetail(over: Partial<DocTemplateDetail> = {}): DocTemplateDetail {
  return {
    ...makeTemplate({ id: 5, kind: 'cmr', name: 'Данные для CMR' }),
    body_html: CMR_BODY,
    header_html: '',
    footer_html: '',
    css: '',
    page: { size: 'A4', landscape: false, margin_top_mm: 20, margin_right_mm: 15, margin_bottom_mm: 20, margin_left_mm: 20 },
    seals: [],
    ...over,
  }
}

export function makeSeal(over: Partial<Seal> = {}): Seal {
  return { id: 3, name: 'Печать ТОО', x_mm: 120, y_mm: 230, width_mm: 40, enabled_default: true, content_type: 'image/png', ...over }
}

export const CATALOG: PlaceholderCatalog = {
  groups: [
    { key: 'doc', label: 'Документ', items: [{ name: 'doc.number', label: 'Номер документа', example: 'CMR-1' }, { name: 'doc.date', label: 'Дата документа' }] },
    { key: 'client', label: 'Клиент', items: [{ name: 'client.name', label: 'Название: клиент', example: 'ТОО "Пример"' }] },
  ],
  tables: [{ name: 'trip.stops', label: 'Точки маршрута рейса', fields: [{ name: 'city', label: 'Город' }, { name: 'date', label: 'Дата' }] }],
}

export function makeChecklist(over: Partial<Checklist> = {}): Checklist {
  return {
    items: [
      { key: 'sender', title: 'Отправитель', hint: 'Графа 1', ok: true, insert: '{{company.name}}' },
      { key: 'consignee', title: 'Получатель', hint: 'Графа 2', ok: false, insert: '{{order.consignee}}' },
    ],
    ok_count: 1,
    total: 2,
    ...over,
  }
}

export function makeVersion(over: Partial<TemplateVersion> = {}): TemplateVersion {
  return {
    id: 21, number: 2, created_at: '2026-11-03T05:00:00Z', created_by: { id: 1, full_name: 'Админ Админов' },
    is_starter: false, is_current: true, summary: '', ...over,
  }
}

export function makeIssued(over: Partial<IssuedDocument> = {}): IssuedDocument {
  return {
    id: 1, kind: 'act', number: 'АКТ-2026-00001', issue_date: '2026-11-02', language: 'ru',
    client: { id: 7, name: 'ТОО Ромашка' }, order: null, trip: null, invoice: { id: 3, number: 'СЧ-2026-00003' },
    template_version: { id: 11, number: 1, template: 1 }, created_by: { id: 1, full_name: 'Админ Админов' },
    created_at: '2026-11-02T05:00:00Z', ...over,
  }
}
