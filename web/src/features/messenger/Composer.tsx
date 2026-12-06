import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Send, X } from '../../shared/ui/icons'
import { getDraft, setDraft } from './drafts'
import { formatPhone } from './format'
import { Quote, Reply } from './icons'
import type { ChatMessage, ChatUser } from './types'

export const MAX_MESSAGE = 4000
const MAX_ROWS_PX = 140

export interface ReplyTarget { message: ChatMessage; quote: string | null }

interface Props {
  /** Ключ черновика (id разговора); в ветке черновик не хранится. */
  draftKey?: number
  /** Кого можно позвать через «@» (без самого пишущего). */
  people: ChatUser[]
  placeholder: string
  reply: ReplyTarget | null
  editing: ChatMessage | null
  /** Увеличивается, чтобы вернуть фокус в поле (после выбора «Ответить» и т.п.). */
  focusSignal: number
  onCancel: () => void
  /** Отправка или сохранение правки; при ошибке текст возвращается в поле. */
  onSubmit: (text: string, mentionIds: number[]) => Promise<unknown>
}

const MENTION_RE = /(?:^|\s)@([^@\s]{0,40})$/

/** Поле ввода: автовысота, «@» с подсказкой людей, плашка ответа/правки, Enter - отправить. */
export function Composer({ draftKey, people, placeholder, reply, editing, focusSignal, onCancel, onSubmit }: Props) {
  const { t } = useTranslation()
  const box = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(() => (draftKey ? getDraft(draftKey) : ''))
  const [picked, setPicked] = useState<ChatUser[]>([])
  const [cursor, setCursor] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const coarse = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches

  // правка: поле заполняется текстом сообщения
  const editId = editing?.id
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- заполняем поле при входе в правку
    if (editing) { setText(editing.text); setPicked(people.filter((p) => editing.mentions.includes(p.id))) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId])
  useEffect(() => { box.current?.focus() }, [focusSignal])
  useEffect(() => { if (draftKey && !editing) setDraft(draftKey, text) }, [draftKey, text, editing])
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${String(Math.min(el.scrollHeight, MAX_ROWS_PX))}px`
  }, [text])

  const before = text.slice(0, cursor)
  const match = MENTION_RE.exec(before)
  const needle = match ? (match[1] ?? '').toLowerCase() : null
  const options = needle === null || dismissed ? [] : people.filter((p) => p.name.toLowerCase().includes(needle)).slice(0, 6)

  const choose = (person: ChatUser) => {
    const head = before.replace(/@([^@\s]{0,40})$/, `@${person.name} `)
    const next = head + text.slice(cursor)
    setText(next)
    setPicked((cur) => (cur.some((p) => p.id === person.id) ? cur : [...cur, person]))
    setActive(0)
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(head.length, head.length); setCursor(head.length) })
  }
  const mentionIds = () => picked.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id)

  const submit = (event?: SyntheticEvent) => {
    event?.preventDefault()
    const body = text.trim()
    if (!body) return
    const ids = mentionIds()
    setText('')
    setPicked([])
    if (draftKey) setDraft(draftKey, '')
    onSubmit(body, ids).catch(() => {
      setText(body)
      setPicked(people.filter((p) => ids.includes(p.id)))
    })
  }
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (options.length > 0) {
      if (event.key === 'ArrowDown') { event.preventDefault(); setActive((i) => (i + 1) % options.length); return }
      if (event.key === 'ArrowUp') { event.preventDefault(); setActive((i) => (i - 1 + options.length) % options.length); return }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        const person = options[Math.min(active, options.length - 1)]
        if (person) choose(person)
        return
      }
      if (event.key === 'Escape') { event.preventDefault(); setDismissed(true); return }
    }
    if (event.key === 'Escape' && (reply || editing)) { event.preventDefault(); setText(editing ? '' : text); onCancel(); return }
    if (event.key === 'Enter' && !event.shiftKey && !coarse && !event.nativeEvent.isComposing) { event.preventDefault(); submit() }
  }

  const bar = editing ?? reply?.message ?? null
  return (
    <form onSubmit={submit} className="relative border-t border-line bg-surface px-3 pb-3 pt-2">
      {bar ? (
        <div className="mb-2 flex items-center gap-2 rounded-lg border-l-2 border-brand-500 bg-surface-2 px-3 py-1.5 text-sm">
          {editing ? <Pencil className="size-4 shrink-0 text-muted" aria-hidden="true" /> : reply?.quote ? <Quote className="size-4 shrink-0 text-muted" aria-hidden="true" /> : <Reply className="size-4 shrink-0 text-muted" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate text-muted">
            {editing ? (
              t('messenger.editing')
            ) : (
              <>
                <span className="font-medium text-brand-600 dark:text-brand-300">{reply?.message.author_name}: </span>
                {reply?.quote ?? reply?.message.text}
              </>
            )}
          </span>
          <button type="button" aria-label={t('messenger.cancel')} onClick={() => { if (editing) setText(''); onCancel() }} className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted hover:bg-line/60 hover:text-ink">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {options.length > 0 ? (
        <ul role="listbox" aria-label={t('messenger.mentionWho')} className="absolute bottom-full left-3 right-3 z-10 mb-1 max-h-56 overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-pop">
          {options.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); choose(p) }}
                onMouseEnter={() => { setActive(i) }}
                className={`flex w-full items-baseline gap-2 rounded-md px-2.5 py-1.5 text-left text-sm ${i === active ? 'bg-brand-50 dark:bg-brand-900/40' : ''}`}
              >
                <span className="truncate font-medium">{p.name}</span>
                {p.phone ? <span className="shrink-0 text-xs text-muted">{formatPhone(p.phone)}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-end gap-2">
        <textarea
          ref={box}
          aria-label={t('messenger.messageLabel')}
          placeholder={placeholder}
          rows={1}
          maxLength={MAX_MESSAGE}
          value={text}
          onChange={(e) => { setText(e.target.value); setCursor(e.target.selectionStart); setDismissed(false); setActive(0) }}
          onSelect={(e) => { setCursor(e.currentTarget.selectionStart) }}
          onKeyDown={onKey}
          className="max-h-36 min-h-9 flex-1 resize-none rounded-control border border-line bg-surface px-3 py-[7px] text-sm leading-5 text-ink outline-brand-500 transition-colors placeholder:text-muted hover:border-slate-300 focus:border-brand-500 dark:hover:border-slate-500"
        />
        <button
          type="submit"
          aria-label={t('messenger.send')}
          title={t('messenger.send')}
          disabled={!text.trim()}
          className="inline-flex size-9 shrink-0 items-center justify-center rounded-control bg-brand-600 text-brand-fg shadow-sm transition-all hover:bg-brand-solid-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="size-[18px]" aria-hidden="true" />
        </button>
      </div>
    </form>
  )
}
