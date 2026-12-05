import { forwardRef, useImperativeHandle, useRef, type KeyboardEvent } from 'react'

export interface CodeAreaHandle {
  focus: () => void
  /** Вставить текст на место курсора (или заменить выделение). */
  insert: (text: string) => void
  textarea: () => HTMLTextAreaElement | null
}

interface Props {
  value: string
  onChange: (value: string) => void
  label: string
  wrap?: boolean
  readOnly?: boolean
  className?: string
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void
}

const FONT = 'font-mono text-[12.5px] leading-5'

/**
 * Лёгкий редактор кода: textarea поверх подложки с номерами строк. Подложка повторяет текст прозрачным
 * шрифтом той же метрики, поэтому номер стоит у начала логической строки и при переносе длинных строк.
 */
export const CodeArea = forwardRef<CodeAreaHandle, Props>(function CodeArea(
  { value, onChange, label, wrap = true, readOnly = false, className = '', onKeyDown },
  ref,
) {
  const area = useRef<HTMLTextAreaElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => ({
    focus: () => { area.current?.focus() },
    textarea: () => area.current,
    insert: (text: string) => {
      const el = area.current
      if (!el) {
        onChange(value + text)
        return
      }
      const start = el.selectionStart
      const end = el.selectionEnd
      const next = value.slice(0, start) + text + value.slice(end)
      onChange(next)
      requestAnimationFrame(() => {
        el.focus()
        el.setSelectionRange(start + text.length, start + text.length)
      })
    },
  }), [onChange, value])

  const lines = value.split('\n')
  const ws = wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
  return (
    <div className={`relative overflow-hidden rounded-control border border-line bg-surface ${className}`}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-10 border-r border-line bg-surface-2/60" />
      <div
        ref={backdrop}
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 overflow-hidden py-2 pl-12 pr-3 text-transparent ${FONT} ${ws}`}
      >
        {lines.map((line, i) => (
          <div key={i} className="relative">
            <span className="absolute -left-12 w-9 select-none text-right text-muted">{i + 1}</span>
            {line || ' '}
          </div>
        ))}
        <div className="h-8" />
      </div>
      <textarea
        ref={area}
        aria-label={label}
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        wrap={wrap ? 'soft' : 'off'}
        onChange={(e) => { onChange(e.target.value) }}
        onKeyDown={(e) => {
          // Tab вставляет отступ, а не уводит фокус из редактора
          if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !readOnly) {
            e.preventDefault()
            const el = e.currentTarget
            const start = el.selectionStart
            const next = `${value.slice(0, start)}  ${value.slice(el.selectionEnd)}`
            onChange(next)
            requestAnimationFrame(() => { el.setSelectionRange(start + 2, start + 2) })
            return
          }
          onKeyDown?.(e)
        }}
        onScroll={(e) => {
          if (backdrop.current) {
            backdrop.current.scrollTop = e.currentTarget.scrollTop
            backdrop.current.scrollLeft = e.currentTarget.scrollLeft
          }
        }}
        className={`relative block h-full min-h-80 w-full resize-y bg-transparent py-2 pl-12 pr-3 text-ink caret-ink outline-none ${FONT} ${ws} ${wrap ? '' : 'overflow-x-auto'}`}
      />
    </div>
  )
})
