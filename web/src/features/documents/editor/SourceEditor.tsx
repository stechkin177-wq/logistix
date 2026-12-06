import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize2, Minimize2, Type, WrapText } from '../../../shared/ui/icons'
import { Toggle } from '../../../shared/ui/Toggle'
import type { PlaceholderCatalog } from '../types'
import { CodeArea, type CodeAreaHandle } from './CodeArea'
import { formatHtml, placeholderPrefix } from './html'
import { TOOL_BTN } from './Menu'
import { ValueMenu } from './ValueMenu'

interface Suggestion { name: string; label: string }

function suggestions(catalog: PlaceholderCatalog | undefined): Suggestion[] {
  if (!catalog) return []
  return [
    ...catalog.groups.flatMap((g) => g.items.map((i) => ({ name: i.name, label: i.label }))),
    ...catalog.tables.flatMap((x) => x.fields.map((f) => ({ name: f.name, label: `${x.label}: ${f.label}` }))),
  ]
}

/**
 * Режим «Показать разметку»: HTML-код с номерами строк. Ctrl+Space - подсказка значений, Ctrl+F - поиск,
 * Ctrl+Shift+F - разложить по строкам.
 */
export function SourceEditor({
  value, onChange, onExit, catalog, label, readOnly,
}: {
  value: string
  onChange: (value: string) => void
  onExit: () => void
  catalog: PlaceholderCatalog | undefined
  label: string
  readOnly: boolean
}) {
  const { t } = useTranslation()
  const code = useRef<CodeAreaHandle>(null)
  const [wrap, setWrap] = useState(true)
  const [full, setFull] = useState(false)
  const [hint, setHint] = useState<{ prefix: string | null; index: number } | null>(null)
  const [search, setSearch] = useState<string | null>(null)
  const all = useMemo(() => suggestions(catalog), [catalog])
  const matches = hint
    ? all.filter((s) => !hint.prefix || s.name.toLowerCase().includes(hint.prefix.toLowerCase()) || s.label.toLowerCase().includes(hint.prefix.toLowerCase())).slice(0, 12)
    : []

  const format = () => { onChange(formatHtml(value)) }

  const complete = (s: Suggestion) => {
    const el = code.current?.textarea()
    setHint(null)
    if (!el) return
    const caret = el.selectionStart
    const prefix = placeholderPrefix(value, caret)
    const start = prefix === null ? caret : caret - prefix.length - 2
    const closed = value.slice(caret).startsWith('}}')
    const text = `{{${s.name}${closed ? '' : '}}'}`
    const next = value.slice(0, start) + text + value.slice(caret)
    onChange(next)
    const pos = start + text.length + (closed ? 2 : 0)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos) })
  }

  const findNext = (query: string) => {
    const el = code.current?.textarea()
    if (!el || !query) return
    const hay = value.toLowerCase()
    const needle = query.toLowerCase()
    let at = hay.indexOf(needle, el.selectionEnd)
    if (at === -1) at = hay.indexOf(needle)
    if (at === -1) return
    el.focus()
    el.setSelectionRange(at, at + needle.length)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.code === 'Space') {
      e.preventDefault()
      setHint({ prefix: placeholderPrefix(value, e.currentTarget.selectionStart), index: 0 })
      return
    }
    if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      format()
      return
    }
    if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      setSearch((s) => s ?? '')
      return
    }
    if (hint) {
      if (e.key === 'Escape') { e.preventDefault(); setHint(null); return }
      if (e.key === 'ArrowDown') { e.preventDefault(); setHint({ ...hint, index: Math.min(hint.index + 1, matches.length - 1) }); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHint({ ...hint, index: Math.max(hint.index - 1, 0) }); return }
      const chosen = matches[hint.index]
      if ((e.key === 'Enter' || e.key === 'Tab') && chosen) { e.preventDefault(); complete(chosen); return }
      setHint(null)
    }
  }

  return (
    <div className={full ? 'fixed inset-0 z-50 flex flex-col gap-2 bg-surface p-4' : 'flex flex-col gap-2'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xs text-muted">{t('documents.editor.sourceTitle')}</span>
        <button type="button" className={TOOL_BTN} disabled={readOnly} onClick={format}>
          <span aria-hidden="true">≡</span>{t('documents.editor.format')}
        </button>
        <Toggle
          role="switch"
          className="min-h-0 text-[13px]"
          label={<span className="inline-flex items-center gap-1.5"><WrapText className="size-4 text-muted" aria-hidden="true" />{t('documents.editor.wrap')}</span>}
          checked={wrap}
          onChange={(e) => { setWrap(e.target.checked) }}
        />
        <button type="button" className={TOOL_BTN} aria-pressed={full} onClick={() => { setFull(!full) }}>
          {full ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}
          {full ? t('documents.editor.exitFullscreen') : t('documents.editor.fullscreen')}
        </button>
        {!readOnly ? (
          <ValueMenu catalog={catalog} onInsert={(text) => { code.current?.insert(text) }} onInsertTable={(html) => { code.current?.insert(`\n${html}\n`) }} />
        ) : null}
        <button type="button" className={`${TOOL_BTN} ml-auto`} onClick={() => { setFull(false); onExit() }}>
          <Type className="size-4" aria-hidden="true" />
          {t('documents.editor.backToText')}
        </button>
      </div>
      <p className="text-xs text-muted">{t('documents.editor.sourceKeys')}</p>
      {search !== null ? (
        <div className="flex items-center gap-2">
          <input
            autoFocus
            type="search"
            aria-label={t('documents.editor.find')}
            placeholder={t('documents.editor.find')}
            value={search}
            className="h-8 w-64 rounded-control border border-line bg-surface px-2 text-sm"
            onChange={(e) => { setSearch(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); findNext(search) }
              if (e.key === 'Escape') { e.preventDefault(); setSearch(null); code.current?.focus() }
            }}
          />
          <button type="button" className={TOOL_BTN} onClick={() => { findNext(search) }}>{t('documents.editor.findNext')}</button>
          <button type="button" className={TOOL_BTN} onClick={() => { setSearch(null) }}>{t('common.close')}</button>
        </div>
      ) : null}
      {hint ? (
        <ul role="listbox" aria-label={t('documents.editor.suggestions')} className="max-h-48 overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-pop">
          {matches.length === 0 ? <li className="px-2 py-1 text-[13px] text-muted">{t('documents.editor.noSuggestions')}</li> : null}
          {matches.map((s, i) => (
            <li
              key={s.name}
              role="option"
              aria-selected={i === hint.index}
              className={`flex cursor-pointer justify-between gap-3 rounded-md px-2 py-1 text-[13px] ${i === hint.index ? 'bg-surface-2' : ''}`}
              onMouseDown={(e) => { e.preventDefault(); complete(s) }}
            >
              <span>{s.label}</span>
              <code className="text-xs text-muted">{`{{${s.name}}}`}</code>
            </li>
          ))}
        </ul>
      ) : null}
      <CodeArea
        ref={code}
        label={label}
        value={value}
        onChange={onChange}
        wrap={wrap}
        readOnly={readOnly}
        className={full ? 'min-h-0 flex-1' : 'h-[32rem]'}
        onKeyDown={onKeyDown}
      />
    </div>
  )
}
