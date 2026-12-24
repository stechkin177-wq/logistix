import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, errorMessage } from '../../../shared/api/errors'
import { digits, sum } from '../../../shared/format/sum'
import { Mic, Send, Square } from '../../../shared/ui/icons'
import { askDriverChat, type ChatEntry } from '../../reports/api'
import type { DriverReportData } from '../../reports/types'
import { newId } from '../offline/store'
import { isOffline } from '../offline/queue'
import { lastUsed, type DraftLine, type DraftMove, type TripDraft } from './draft'
import { canRecord, startRecording, type Recording } from './recorder'
import { Head, useDayText } from './ui'

interface Message { role: 'driver' | 'assistant'; text: string; keys?: string[]; options?: string[]; error?: boolean }
const storeKey = (trip: number) => `driver-chat-${String(trip)}`
const load = (trip: number): Message[] => { try { return JSON.parse(sessionStorage.getItem(storeKey(trip)) ?? '[]') as Message[] } catch { return [] } }

/** Запись, как её прочтёт водитель: «Стоянка, 300 ₽». */
export function useEntryText() {
  const { t } = useTranslation()
  const line = (l: DraftLine): string => {
    if (l.kind === 'expense') return `${l.note}, ${sum(l.amount, l.currency)}`
    const what = l.fuel_card ? t('driver.money.fuelCard') : t('reports.lines.fuel')
    return `${what}${l.reefer ? ` (${t('driver.money.reefer').toLowerCase()})` : ''}, ${t('reports.driver.litersShort', { value: digits(l.liters) })}${l.fuel_card ? '' : `, ${sum(l.amount, l.currency)}`}`
  }
  const move = (m: DraftMove): string => m.kind === 'exchange'
    ? `${t('driver.money.exchange')}: ${sum(m.amount, m.currency)} → ${sum(m.to_amount, m.to_currency ?? '')}`
    : `${t(`driver.money.kinds.${m.kind}`)}, ${sum(m.amount, m.currency)}`
  return { line, move }
}

/** Помощник: водитель пишет или говорит, записи появляются в отчёте сразу; нажатие на запись - правка. */
export function ChatView({ tripId, data, draft, country, onAdd, onEdit, onBack }: {
  tripId: number; data: DriverReportData; draft: TripDraft; country: string
  onAdd: (lines: DraftLine[], moves: DraftMove[]) => void; onEdit: (key: string) => void; onBack: () => void
}) {
  const { t } = useTranslation()
  const day = useDayText()
  const text = useEntryText()
  const [messages, setMessages] = useState<Message[]>(() => load(tripId))
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState<Recording | null>(null)
  const active = useRef<Recording | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { try { sessionStorage.setItem(storeKey(tripId), JSON.stringify(messages.slice(-40))) } catch { /* память закрыта */ } }, [tripId, messages])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages, busy])
  useEffect(() => () => { active.current?.cancel() }, [])
  const say = (m: Message) => { setMessages((all) => [...all, m]) }

  const ask = async (input: { text?: string; audio?: Blob }) => {
    if (busy) return
    setBusy(true)
    setTyped('')
    if (input.text) say({ role: 'driver', text: input.text })
    try {
      const names = (m: Message) => (m.keys ?? []).map((k) => { const l = draft.lines.find((x) => x.key === k); const v = draft.moves.find((x) => x.key === k); return l ? text.line(l) : v ? text.move(v) : '' }).filter(Boolean).join('; ')
      const history = messages.filter((m) => !m.error).slice(-10).map((m) => ({ role: m.role, text: [names(m) && `${t('driver.money.saved')}: ${names(m)}`, m.text].filter(Boolean).join('. ') }))
      const reply = await askDriverChat(tripId, { ...input, history, country, currency: lastUsed(draft, data.form, data.currencies.map((c) => c.code)).currency })
      if (input.audio) say({ role: 'driver', text: reply.heard || '…' })
      const lines: DraftLine[] = []
      const moves: DraftMove[] = []
      for (const { type, ...entry } of reply.entries as (ChatEntry & { type: string })[]) {
        const key = newId()
        if (type === 'line') lines.push({ ...entry, key } as DraftLine)
        else moves.push({ ...entry, key } as DraftMove)
      }
      if (lines.length + moves.length > 0) onAdd(lines, moves)
      say({ role: 'assistant', text: reply.question, keys: [...lines, ...moves].map((x) => x.key), options: reply.options })
    } catch (e) {
      say({ role: 'assistant', text: e instanceof ApiError && e.status === 503 ? t('driver.money.chatDown') : isOffline(e) ? t('driver.money.chatOffline') : errorMessage(e, t), error: true })
      if (input.text) setTyped(input.text)
    } finally {
      setBusy(false)
    }
  }

  const finishVoice = async () => {
    const current = active.current
    active.current = null
    setRecording(null)
    if (!current) return
    try { await ask({ audio: await current.stop() }) } catch { say({ role: 'assistant', text: t('driver.money.noVoice'), error: true }) }
  }
  const startVoice = async () => {
    try {
      const next = await startRecording(() => { void finishVoice() })
      active.current = next
      setRecording(next)
    } catch { say({ role: 'assistant', text: t('driver.money.noMic'), error: true }) }
  }

  const card = (key: string) => {
    const l = draft.lines.find((x) => x.key === key)
    const m = draft.moves.find((x) => x.key === key)
    if (!l && !m) return null
    const place = l?.country ? data.form.countries.find((c) => c.code === l.country)?.name : ''
    return (
      <button key={key} type="button" onClick={() => { onEdit(key) }} className="block w-full text-left">
        <b className="block font-semibold">{l ? text.line(l) : m ? text.move(m) : ''}</b>
        <span className="text-xs text-muted">{[place, day(l?.spent_on ?? m?.on)].filter(Boolean).join(', ')}</span>
      </button>
    )
  }
  const last = messages[messages.length - 1]
  return (
    <div className="flex min-h-full flex-col">
      <Head title={t('driver.money.chat')} onBack={onBack} />
      <div className="flex-1 space-y-2.5 py-3" aria-live="polite" data-testid="driver-chat">
        {messages.length === 0 ? <p className="text-sm leading-relaxed text-muted">{t('driver.money.chatHint')}</p> : null}
        {messages.map((m, i) => (m.role === 'driver'
          ? <p key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-[15px] text-brand-fg">{m.text}</p>
          : (
            <div key={i} className={`w-fit max-w-[85%] space-y-2 rounded-2xl rounded-bl-md border px-3.5 py-2 text-[15px] ${m.error ? 'border-red-300 text-red-700 dark:border-red-800 dark:text-red-300' : 'border-line bg-surface'}`}>
              {(m.keys ?? []).map(card)}
              {m.text ? <p>{m.text}</p> : (m.keys ?? []).length > 0 ? <p className="text-xs text-muted">{t('driver.money.saved')}</p> : null}
            </div>
          )))}
        {busy ? <p className="text-sm text-muted">{t('driver.money.thinking')}</p> : null}
        {!busy && last?.role === 'assistant' && (last.options ?? []).length > 0 ? (
          <div className="flex flex-wrap gap-2">{(last.options ?? []).map((o) => <button key={o} type="button" onClick={() => { void ask({ text: o }) }} className="min-h-10 rounded-full border border-brand-600 px-4 text-sm font-medium text-brand-700 dark:text-brand-300">{o}</button>)}</div>
        ) : null}
        <div ref={end} />
      </div>
      <form className="sticky bottom-0 flex items-center gap-2 bg-canvas py-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) void ask({ text: typed.trim() }) }}>
        {recording ? <p className="flex min-h-12 flex-1 items-center gap-2 px-2 text-sm font-medium text-red-700 dark:text-red-300"><span className="size-2.5 animate-pulse rounded-full bg-red-600" />{t('driver.money.listening')}</p>
          : <input aria-label={t('driver.money.chatInput')} placeholder={t('driver.money.chatInput')} value={typed} onChange={(e) => { setTyped(e.target.value) }} className="min-h-12 min-w-0 flex-1 rounded-full border border-line bg-surface px-4 text-base outline-brand-500" />}
        {recording ? <Round icon={Square} label={t('driver.money.stop')} onClick={() => { void finishVoice() }} />
          : typed.trim() || !canRecord() ? <Round icon={Send} submit label={t('driver.money.send')} disabled={busy || typed.trim() === ''} />
            : <Round icon={Mic} label={t('driver.money.speak')} disabled={busy} onClick={() => { void startVoice() }} />}
      </form>
    </div>
  )
}

function Round({ icon: Icon, label, submit, ...rest }: { icon: typeof Mic; label: string; submit?: boolean; disabled?: boolean; onClick?: () => void }) {
  return <button type={submit ? 'submit' : 'button'} aria-label={label} title={label} {...rest} className="grid size-12 shrink-0 place-items-center rounded-full bg-brand-600 text-brand-fg disabled:opacity-50"><Icon className="size-5" aria-hidden="true" /></button>
}
