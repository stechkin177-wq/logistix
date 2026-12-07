import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bold, Italic, Link, List, ListOrdered, Underline, type LucideIcon } from '../../shared/ui/icons'
import { FIELD_CLASS, LABEL_CLASS } from '../../shared/ui/fieldStyles'

const TOOL =
  'inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-ink transition-colors hover:bg-surface-2 aria-pressed:bg-brand-50 aria-pressed:text-brand-700 dark:aria-pressed:bg-white/10 dark:aria-pressed:text-brand-100'

function Tool({ icon: Icon, label, active, onClick }: { icon: LucideIcon; label: string; active: boolean; onClick: () => void }): ReactNode {
  return (
    <button type="button" className={TOOL} aria-label={label} title={label} aria-pressed={active} onMouseDown={(e) => { e.preventDefault() }} onClick={onClick}>
      <Icon className="size-4" aria-hidden="true" />
    </button>
  )
}

function Toolbar({ editor }: { editor: Editor }) {
  const { t } = useTranslation()
  const link = () => {
    const prev = (editor.getAttributes('link').href as string | undefined) ?? ''
    const url = window.prompt(t('mail.editorLinkPrompt'), prev)
    if (url === null) return
    if (url.trim() === '') editor.chain().focus().extendMarkRange('link').unsetLink().run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
  }
  return (
    <div className="flex flex-wrap gap-0.5 border-b border-line p-1">
      <Tool icon={Bold} label={t('mail.editorBold')} active={editor.isActive('bold')} onClick={() => { editor.chain().focus().toggleBold().run() }} />
      <Tool icon={Italic} label={t('mail.editorItalic')} active={editor.isActive('italic')} onClick={() => { editor.chain().focus().toggleItalic().run() }} />
      <Tool icon={Underline} label={t('mail.editorUnderline')} active={editor.isActive('underline')} onClick={() => { editor.chain().focus().toggleUnderline().run() }} />
      <Tool icon={List} label={t('mail.editorBullets')} active={editor.isActive('bulletList')} onClick={() => { editor.chain().focus().toggleBulletList().run() }} />
      <Tool icon={ListOrdered} label={t('mail.editorNumbers')} active={editor.isActive('orderedList')} onClick={() => { editor.chain().focus().toggleOrderedList().run() }} />
      <Tool icon={Link} label={t('mail.editorLink')} active={editor.isActive('link')} onClick={link} />
    </div>
  )
}

/** Текст письма с минимальным оформлением (жирный, курсив, подчёркивание, списки, ссылка); значение - HTML. */
export function MailEditor({ value, onChange, label }: { value: string; onChange: (html: string) => void; label: string }) {
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: false, codeBlock: false, code: false, blockquote: false, horizontalRule: false, strike: false, link: { openOnClick: false, autolink: true } })],
    content: value,
    editorProps: { attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true', class: 'min-h-40 px-3 py-2 text-sm outline-none [&_a]:text-brand-700 [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1' } },
    onUpdate: ({ editor: e }) => { onChange(e.isEmpty ? '' : e.getHTML()) },
  })
  // внешняя замена текста (шаблон, смена подписи): совпадающее значение не трогаем, чтобы не сбивать курсор
  useEffect(() => {
    if (value !== (editor.isEmpty ? '' : editor.getHTML())) editor.commands.setContent(value, { emitUpdate: false })
  }, [value, editor])
  return (
    <div className="space-y-1">
      <span className={LABEL_CLASS}>{label}</span>
      <div className={`${FIELD_CLASS} h-auto! p-0! overflow-hidden`}>
        <Toolbar editor={editor} />
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
