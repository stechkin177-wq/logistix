import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Braces, ChevronRight } from '../../../shared/ui/icons'
import type { PlaceholderCatalog, PlaceholderTable } from '../types'
import { Dropdown, MENU_ITEM } from './Menu'

const TABLES = '__tables__'

/** Таблица с повтором строки по списку: заголовок из подписей полей, строка data-repeat со значениями. */
export function repeatTableHtml(table: PlaceholderTable): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const head = table.fields.map((f) => `<th>${esc(f.label)}</th>`).join('')
  const row = table.fields.map((f) => `<td>{{${f.name}}}</td>`).join('')
  return `<table style="width:100%"><tr>${head}</tr><tr data-repeat="${esc(table.name)}">${row}</tr></table>`
}

/**
 * Меню «Значение»: каскад группы -> значения; вставляет {{путь}}. Последняя группа - таблицы (списки):
 * поле элемента ({{city}}) или целая таблица с повтором строки.
 */
export function ValueMenu({
  catalog, onInsert, onInsertTable,
}: {
  catalog: PlaceholderCatalog | undefined
  onInsert: (text: string) => void
  onInsertTable: (html: string) => void
}) {
  const { t } = useTranslation()
  const [group, setGroup] = useState<string | null>(null)
  const [table, setTable] = useState<string | null>(null)
  const groups = catalog?.groups ?? []
  const tables = catalog?.tables ?? []
  const activeGroup = groups.find((g) => g.key === group)
  const activeTable = tables.find((x) => x.name === table)
  const column = 'flex max-h-80 min-w-52 flex-col gap-0.5 overflow-y-auto p-0.5'
  return (
    <Dropdown
      label={t('documents.editor.value')}
      title={t('documents.editor.valueHint')}
      trigger={<><Braces className="size-4" aria-hidden="true" /><span>{t('documents.editor.value')}</span></>}
    >
      {(close) => (
        <div className="flex items-start gap-1">
          <div className={column}>
            {catalog === undefined ? <p className="px-2.5 py-1.5 text-[13px] text-muted">{t('common.loading')}</p> : null}
            {groups.map((g) => (
              <button
                key={g.key}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={group === g.key}
                className={`${MENU_ITEM} ${group === g.key ? 'bg-surface-2' : ''}`}
                onMouseDown={(e) => { e.preventDefault() }}
                onMouseEnter={() => { setGroup(g.key); setTable(null) }}
                onClick={() => { setGroup(g.key); setTable(null) }}
              >
                {g.label}
                <ChevronRight className="size-4 text-muted" aria-hidden="true" />
              </button>
            ))}
            {tables.length > 0 ? (
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={group === TABLES}
                className={`${MENU_ITEM} ${group === TABLES ? 'bg-surface-2' : ''}`}
                onMouseDown={(e) => { e.preventDefault() }}
                onMouseEnter={() => { setGroup(TABLES) }}
                onClick={() => { setGroup(TABLES) }}
              >
                {t('documents.editor.tablesGroup')}
                <ChevronRight className="size-4 text-muted" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          {activeGroup ? (
            <div role="menu" aria-label={activeGroup.label} className={`${column} border-l border-line pl-1`}>
              {activeGroup.items.map((item) => (
                <button
                  key={item.name}
                  type="button"
                  role="menuitem"
                  title={item.example ? `{{${item.name}}} · ${item.example}` : `{{${item.name}}}`}
                  className={MENU_ITEM}
                  onMouseDown={(e) => { e.preventDefault() }}
                  onClick={() => { close(); onInsert(`{{${item.name}}}`) }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
          {group === TABLES ? (
            <div role="menu" aria-label={t('documents.editor.tablesGroup')} className={`${column} border-l border-line pl-1`}>
              {tables.map((x) => (
                <button
                  key={x.name}
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={table === x.name}
                  className={`${MENU_ITEM} ${table === x.name ? 'bg-surface-2' : ''}`}
                  onMouseDown={(e) => { e.preventDefault() }}
                  onMouseEnter={() => { setTable(x.name) }}
                  onClick={() => { setTable(x.name) }}
                >
                  {x.label}
                  <ChevronRight className="size-4 text-muted" aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : null}
          {group === TABLES && activeTable ? (
            <div role="menu" aria-label={activeTable.label} className={`${column} border-l border-line pl-1`}>
              <button
                type="button"
                role="menuitem"
                className={`${MENU_ITEM} font-medium`}
                onMouseDown={(e) => { e.preventDefault() }}
                onClick={() => { close(); onInsertTable(repeatTableHtml(activeTable)) }}
              >
                {t('documents.editor.insertRepeatTable')}
              </button>
              {activeTable.fields.map((f) => (
                <button
                  key={f.name}
                  type="button"
                  role="menuitem"
                  title={`{{${f.name}}}`}
                  className={MENU_ITEM}
                  onMouseDown={(e) => { e.preventDefault() }}
                  onClick={() => { close(); onInsert(`{{${f.name}}}`) }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </Dropdown>
  )
}
