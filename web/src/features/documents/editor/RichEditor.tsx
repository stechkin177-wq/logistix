import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../shared/ui/Button'
import { Dialog } from '../../../shared/ui/Dialog'
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, Code, Highlighter, IndentDecrease, IndentIncrease,
  Italic, Link, List, ListChevronsUpDown, ListOrdered, Pilcrow, Redo2, RemoveFormatting, Scaling, Strikethrough, Table, Underline,
  Undo2, type LucideIcon,
} from '../../../shared/ui/icons'
import { TextField } from '../../../shared/ui/TextField'
import type { PageSettings, PlaceholderCatalog } from '../types'
import { editorExtensions } from './extensions'
import { cleanEditorHtml, formatHtml } from './html'
import { Dropdown, MENU_ITEM, TOOL_BTN } from './Menu'
import { SourceEditor } from './SourceEditor'
import { ValueMenu } from './ValueMenu'

export const FONTS = ['Arial', 'Times New Roman', 'Calibri', 'Cambria', 'Courier New'] as const
export const FONT_SIZES = ['8pt', '9pt', '10pt', '11pt', '12pt', '14pt', '16pt', '20pt'] as const
export const LINE_HEIGHTS = ['1', '1.15', '1.5', '2'] as const

/** Размер листа в мм (книжная ориентация). */
const SHEET: Record<PageSettings['size'], [number, number]> = { A4: [210, 297], A5: [148, 210], Letter: [216, 279] }

export interface RichEditorHandle {
  /** Вставка текста в позицию курсора; false - редактор сейчас не принимает вставку. */
  insert: (text: string) => boolean
}

interface Props {
  value: string
  onChange: (html: string) => void
  /** Доступное имя области текста («Текст документа», «Верхний колонтитул»...). */
  label: string
  catalog: PlaceholderCatalog | undefined
  page: PageSettings
  /** Колонтитул: лист невысокий. */
  compact?: boolean
  readOnly?: boolean
  /** Без меню «Значение»: текст уже без подстановок (выданный документ). */
  noValues?: boolean
}

function ToolButton({ icon: Icon, label, onClick, active, disabled, children }: {
  icon?: LucideIcon; label: string; onClick: () => void; active?: boolean; disabled?: boolean; children?: ReactNode
}) {
  return (
    <button
      type="button"
      className={TOOL_BTN}
      aria-label={label}
      title={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      onMouseDown={(e) => { e.preventDefault() }}
      onClick={onClick}
    >
      {Icon ? <Icon className="size-4" aria-hidden="true" /> : null}
      {children}
    </button>
  )
}

function ToolSelect({ label, value, options, onChange, placeholder, width }: {
  label: string; value: string; options: readonly string[]; onChange: (v: string) => void; placeholder: string; width: string
}) {
  const all = value && !options.includes(value) ? [value, ...options] : options
  return (
    <select
      aria-label={label}
      title={label}
      value={value}
      onChange={(e) => { onChange(e.target.value) }}
      className={`h-8 ${width} rounded-md border border-line bg-surface px-1.5 text-[13px] text-ink`}
    >
      <option value="">{placeholder}</option>
      {all.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  )
}

function ColorTool({ icon: Icon, label, onPick }: { icon: LucideIcon; label: string; onPick: (color: string) => void }) {
  return (
    <label className={`${TOOL_BTN} relative cursor-pointer`} title={label}>
      <Icon className="size-4" aria-hidden="true" />
      <input type="color" aria-label={label} className="absolute inset-0 size-full cursor-pointer opacity-0" onChange={(e) => { onPick(e.target.value) }} />
    </label>
  )
}

const MM = /^(-?\d+(?:\.\d+)?)mm$/

function shiftIndent(editor: Editor, delta: number) {
  if (editor.isActive('listItem')) {
    editor.chain().focus()[delta > 0 ? 'sinkListItem' : 'liftListItem']('listItem').run()
    return
  }
  const current = String(editor.getAttributes('paragraph').marginLeft ?? editor.getAttributes('heading').marginLeft ?? '')
  const mm = MM.exec(current)
  const next = Math.max(0, (mm ? Number(mm[1]) : 0) + delta)
  const value = next === 0 ? null : `${String(next)}mm`
  editor.chain().focus().updateAttributes('paragraph', { marginLeft: value }).updateAttributes('heading', { marginLeft: value }).run()
}

function TableMenu({ editor, catalog }: { editor: Editor; catalog: PlaceholderCatalog | undefined }) {
  const { t } = useTranslation()
  const inTable = editor.isActive('table')
  const repeat = String(editor.getAttributes('tableRow')['data-repeat'] ?? '')
  const item = (label: string, run: () => void, disabled = false) => (
    <button key={label} type="button" role="menuitem" className={MENU_ITEM} disabled={disabled} onMouseDown={(e) => { e.preventDefault() }} onClick={run}>
      {label}
    </button>
  )
  return (
    <Dropdown
      label={t('documents.editor.table')}
      trigger={<><Table className="size-4" aria-hidden="true" /><ChevronDown className="size-3" aria-hidden="true" /></>}
    >
      {(close) => {
        const run = (fn: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>) => () => { fn(editor.chain().focus()).run(); close() }
        return (
          <>
            {item(t('documents.editor.tableInsert'), run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })))}
            {inTable ? (
              <>
                {item(t('documents.editor.rowAbove'), run((c) => c.addRowBefore()))}
                {item(t('documents.editor.rowBelow'), run((c) => c.addRowAfter()))}
                {item(t('documents.editor.rowDelete'), run((c) => c.deleteRow()))}
                {item(t('documents.editor.colLeft'), run((c) => c.addColumnBefore()))}
                {item(t('documents.editor.colRight'), run((c) => c.addColumnAfter()))}
                {item(t('documents.editor.colDelete'), run((c) => c.deleteColumn()))}
                {item(t('documents.editor.cellsMerge'), run((c) => c.mergeCells()), !editor.can().mergeCells())}
                {item(t('documents.editor.cellSplit'), run((c) => c.splitCell()), !editor.can().splitCell())}
                {item(t('documents.editor.headerRow'), run((c) => c.toggleHeaderRow()))}
                <div className="my-0.5 border-t border-line" />
                <p className="px-2.5 pt-1 text-xs text-muted">{t('documents.editor.repeatRow')}</p>
                {(catalog?.tables ?? []).map((x) =>
                  item(
                    `${repeat === x.name ? '✓ ' : ''}${x.label}`,
                    run((c) => c.updateAttributes('tableRow', { 'data-repeat': x.name })),
                  ),
                )}
                {repeat ? item(t('documents.editor.repeatOff'), run((c) => c.updateAttributes('tableRow', { 'data-repeat': null }))) : null}
                <div className="my-0.5 border-t border-line" />
                {item(t('documents.editor.tableDelete'), run((c) => c.deleteTable()))}
              </>
            ) : null}
          </>
        )
      }}
    </Dropdown>
  )
}

function LinkDialog({ initial, onClose, onApply }: { initial: string; onClose: () => void; onApply: (href: string) => void }) {
  const { t } = useTranslation()
  const [href, setHref] = useState(initial)
  return (
    <Dialog
      open
      title={t('documents.editor.link')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={() => { onApply(href.trim()) }}>{t('common.save')}</Button>
        </>
      }
    >
      <TextField label={t('documents.editor.linkUrl')} data-autofocus value={href} placeholder="https://" hint={t('documents.editor.linkHint')} onChange={(e) => { setHref(e.target.value) }} />
    </Dialog>
  )
}

function Toolbar({
  editor, catalog, onSource, marks, setMarks, zoom, setZoom, noValues,
}: {
  editor: Editor
  catalog: PlaceholderCatalog | undefined
  noValues?: boolean
  onSource: () => void
  marks: boolean
  setMarks: (v: boolean) => void
  zoom: number
  setZoom: (v: number) => void
}) {
  const { t } = useTranslation()
  const [link, setLink] = useState<string | null>(null)
  const chain = () => editor.chain().focus()
  const textStyle = editor.getAttributes('textStyle')
  const lineHeight = String(editor.getAttributes('paragraph').lineHeight ?? editor.getAttributes('heading').lineHeight ?? '')
  const sep = <span className="mx-0.5 h-5 w-px bg-line" aria-hidden="true" />
  return (
    <div role="toolbar" aria-label={t('documents.editor.toolbar')} className="flex flex-col gap-1 border-b border-line px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-0.5">
        <ToolButton icon={Undo2} label={t('documents.editor.undo')} disabled={!editor.can().undo()} onClick={() => { chain().undo().run() }} />
        <ToolButton icon={Redo2} label={t('documents.editor.redo')} disabled={!editor.can().redo()} onClick={() => { chain().redo().run() }} />
        {sep}
        <ToolSelect
          label={t('documents.editor.font')}
          placeholder={t('documents.editor.font')}
          width="w-36"
          options={FONTS}
          value={String(textStyle.fontFamily ?? '')}
          onChange={(v) => { if (v) chain().setFontFamily(v).run(); else chain().unsetFontFamily().run() }}
        />
        <ToolSelect
          label={t('documents.editor.fontSize')}
          placeholder={t('documents.editor.fontSize')}
          width="w-24"
          options={FONT_SIZES}
          value={String(textStyle.fontSize ?? '')}
          onChange={(v) => { if (v) chain().setFontSize(v).run(); else chain().unsetFontSize().run() }}
        />
        {sep}
        <ToolButton icon={Bold} label={t('documents.editor.bold')} active={editor.isActive('bold')} onClick={() => { chain().toggleBold().run() }} />
        <ToolButton icon={Italic} label={t('documents.editor.italic')} active={editor.isActive('italic')} onClick={() => { chain().toggleItalic().run() }} />
        <ToolButton icon={Underline} label={t('documents.editor.underline')} active={editor.isActive('underline')} onClick={() => { chain().toggleUnderline().run() }} />
        <ToolButton icon={Strikethrough} label={t('documents.editor.strike')} active={editor.isActive('strike')} onClick={() => { chain().toggleStrike().run() }} />
        <ColorTool icon={Baseline} label={t('documents.editor.color')} onPick={(c) => { chain().setColor(c).run() }} />
        <ColorTool icon={Highlighter} label={t('documents.editor.highlight')} onPick={(c) => { chain().setBackgroundColor(c).run() }} />
        <ToolButton icon={RemoveFormatting} label={t('documents.editor.clear')} onClick={() => { chain().unsetAllMarks().run() }} />
      </div>
      <div className="flex flex-wrap items-center gap-0.5">
        <ToolButton icon={List} label={t('documents.editor.bulletList')} active={editor.isActive('bulletList')} onClick={() => { chain().toggleBulletList().run() }} />
        <ToolButton icon={ListOrdered} label={t('documents.editor.orderedList')} active={editor.isActive('orderedList')} onClick={() => { chain().toggleOrderedList().run() }} />
        <ToolButton icon={IndentDecrease} label={t('documents.editor.outdent')} onClick={() => { shiftIndent(editor, -10) }} />
        <ToolButton icon={IndentIncrease} label={t('documents.editor.indent')} onClick={() => { shiftIndent(editor, 10) }} />
        {sep}
        <ToolButton icon={AlignLeft} label={t('documents.editor.alignLeft')} active={editor.isActive({ textAlign: 'left' })} onClick={() => { chain().setTextAlign('left').run() }} />
        <ToolButton icon={AlignCenter} label={t('documents.editor.alignCenter')} active={editor.isActive({ textAlign: 'center' })} onClick={() => { chain().setTextAlign('center').run() }} />
        <ToolButton icon={AlignRight} label={t('documents.editor.alignRight')} active={editor.isActive({ textAlign: 'right' })} onClick={() => { chain().setTextAlign('right').run() }} />
        <ToolButton icon={AlignJustify} label={t('documents.editor.alignJustify')} active={editor.isActive({ textAlign: 'justify' })} onClick={() => { chain().setTextAlign('justify').run() }} />
        <span className="inline-flex items-center gap-0.5">
          <ListChevronsUpDown className="size-4 text-muted" aria-hidden="true" />
          <ToolSelect
            label={t('documents.editor.lineHeight')}
            placeholder={t('documents.editor.lineHeight')}
            width="w-28"
            options={LINE_HEIGHTS}
            value={lineHeight}
            onChange={(v) => {
              const value = v || null
              chain().updateAttributes('paragraph', { lineHeight: value }).updateAttributes('heading', { lineHeight: value }).run()
            }}
          />
        </span>
        {sep}
        <TableMenu editor={editor} catalog={catalog} />
        <ToolButton icon={Link} label={t('documents.editor.link')} active={editor.isActive('link')} onClick={() => { setLink(String(editor.getAttributes('link').href ?? '')) }} />
        {sep}
        <ToolButton icon={Pilcrow} label={t('documents.editor.marks')} active={marks} onClick={() => { setMarks(!marks) }} />
        <ToolButton icon={Scaling} label={zoom === 1 ? t('documents.editor.zoomFit') : t('documents.editor.zoomNatural')} onClick={() => { setZoom(zoom === 1 ? 0.76 : 1) }}>
          <span className="text-xs text-muted">{zoom === 1 ? '100 %' : '76 %'}</span>
        </ToolButton>
        {noValues ? null : (
          <ValueMenu
            catalog={catalog}
            onInsert={(text) => { chain().insertContent(text).run() }}
            onInsertTable={(html) => { chain().insertContent(html).run() }}
          />
        )}
        <span className="ml-auto" />
        <ToolButton icon={Code} label={t('documents.editor.showSource')} onClick={onSource} />
      </div>
      {link !== null ? (
        <LinkDialog
          initial={link}
          onClose={() => { setLink(null) }}
          onApply={(href) => {
            setLink(null)
            if (href) chain().extendMarkRange('link').setLink({ href }).run()
            else chain().extendMarkRange('link').unsetLink().run()
          }}
        />
      ) : null}
    </div>
  )
}

/** Стили листа в редакторе: как в печати (Arial 11pt, таблицы с серой рамкой, если не border="0"). */
const SHEET_CSS = `
.doc-sheet { font-family: Arial, "Liberation Sans", sans-serif; font-size: 11pt; color: #111; line-height: 1.25; }
.doc-sheet .ProseMirror { outline: none; min-height: 4rem; }
.doc-sheet p { margin: 0 0 4pt; }
.doc-sheet h1 { font-size: 16pt; font-weight: 700; margin: 0 0 6pt; } .doc-sheet h2 { font-size: 13pt; font-weight: 700; margin: 0 0 6pt; }
.doc-sheet h3 { font-size: 12pt; font-weight: 700; margin: 0 0 4pt; } .doc-sheet h4 { font-weight: 700; margin: 0 0 4pt; }
.doc-sheet ul { list-style: disc; padding-left: 7mm; } .doc-sheet ol { list-style: decimal; padding-left: 7mm; }
.doc-sheet a { color: #1d4ed8; text-decoration: underline; }
.doc-sheet table { border-collapse: collapse; width: 100%; margin: 0 0 4pt; }
.doc-sheet table:has(colgroup) { table-layout: fixed; }
.doc-sheet th, .doc-sheet td { padding: 4pt 6pt; text-align: left; vertical-align: top; position: relative; }
.doc-sheet th { font-weight: 700; }
.doc-sheet table:not([border="0"]) th, .doc-sheet table:not([border="0"]) td { border: 1px solid #999; }
.doc-sheet td p, .doc-sheet th p { margin: 0; }
.doc-sheet tr[data-repeat] td, .doc-sheet tr[data-repeat] th { background: #eff6ff; }
.doc-sheet .selectedCell::after { content: ""; position: absolute; inset: 0; background: rgba(59,130,246,.15); pointer-events: none; }
.doc-sheet.show-marks p::after, .doc-sheet.show-marks h1::after, .doc-sheet.show-marks h2::after, .doc-sheet.show-marks h3::after, .doc-sheet.show-marks h4::after { content: "¶"; color: #94a3b8; margin-left: 2px; }
.doc-sheet.show-marks td, .doc-sheet.show-marks th { outline: 1px dashed #94a3b8; outline-offset: -1px; }
.doc-sheet.show-marks [data-repeat] { outline: 1px dashed #3b82f6; }
`

/**
 * Визуальный редактор одного блока шаблона (текст, верхний или нижний колонтитул) на листе нужного формата,
 * с переключением в режим разметки. Изменения отдаются наружу HTML-строкой.
 */
export const RichEditor = forwardRef<RichEditorHandle, Props>(function RichEditor(
  { value, onChange, label, catalog, page, compact = false, readOnly = false, noValues = false },
  ref,
) {
  const { t } = useTranslation()
  const changeRef = useRef(onChange)
  useLayoutEffect(() => { changeRef.current = onChange })
  const [source, setSource] = useState<string | null>(null)
  const [marks, setMarks] = useState(false)
  const [zoom, setZoom] = useState(0.76)
  const editor = useEditor({
    extensions: editorExtensions(),
    content: value,
    editable: !readOnly,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { 'aria-label': label, 'aria-multiline': 'true', role: 'textbox' } },
    onUpdate: ({ editor: e }) => { changeRef.current(cleanEditorHtml(e.getHTML())) },
  })

  useImperativeHandle(ref, () => ({
    insert: (text: string) => {
      if (source !== null) {
        const next = `${source}${source.endsWith('\n') ? '' : '\n'}<p>${text}</p>`
        setSource(next)
        onChange(next)
        return true
      }
      if (readOnly) return false
      return editor.chain().focus().insertContent(text).run()
    },
  }), [editor, onChange, readOnly, source])

  const [w, h] = SHEET[page.size]
  const width = page.landscape ? h : w
  const height = page.landscape ? w : h

  if (source !== null) {
    return (
      <div className="rounded-card border border-line bg-surface p-3">
        <SourceEditor
          value={source}
          label={t('documents.editor.sourceLabel', { name: label })}
          catalog={catalog}
          readOnly={readOnly}
          onChange={(next) => { setSource(next); onChange(next) }}
          onExit={() => {
            editor.commands.setContent(source, { emitUpdate: false })
            setSource(null)
          }}
        />
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <style>{SHEET_CSS}</style>
      {readOnly ? null : (
        <Toolbar
          editor={editor}
          catalog={catalog}
          noValues={noValues}
          marks={marks}
          setMarks={setMarks}
          zoom={zoom}
          setZoom={setZoom}
          onSource={() => { setSource(formatHtml(value)) }}
        />
      )}
      {readOnly ? (
        <div className="flex justify-end border-b border-line px-2 py-1">
          <ToolButton icon={Code} label={t('documents.editor.showSource')} onClick={() => { setSource(formatHtml(value)) }} />
        </div>
      ) : null}
      <div className="thin-scroll max-h-[75vh] overflow-auto bg-surface-2 p-4">
        <div
          className={`doc-sheet mx-auto bg-white shadow-card ${marks ? 'show-marks' : ''}`}
          style={{
            zoom,
            width: `${String(width)}mm`,
            minHeight: `${String(compact ? 40 : height)}mm`,
            padding: `${String(page.margin_top_mm)}mm ${String(page.margin_right_mm)}mm ${String(page.margin_bottom_mm)}mm ${String(page.margin_left_mm)}mm`,
          }}
          onClick={() => { if (!readOnly && !editor.isFocused) editor.commands.focus('end') }}
        >
          <EditorContent editor={editor} />
        </div>
      </div>
    </div>
  )
})
