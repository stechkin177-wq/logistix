import { useRef, useState, type PointerEvent, type ReactNode } from 'react'

/** Ширина открытых кнопок под строкой. */
const OPEN = 144
/** Сдвиг, после которого движение считаем смахиванием, а не нажатием. */
const START = 8

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Строку смахнули почти до конца: сразу главное действие. */
  onFull: () => void
  actions: ReactNode
  children: ReactNode
}

/** Строка, которую пальцем сдвигают влево: открываются кнопки, полный сдвиг сразу выполняет действие. */
export function SwipeRow({ open, onOpenChange, onFull, actions, children }: Props) {
  const [drag, setDrag] = useState<number | null>(null)
  const start = useRef<{ x: number; y: number; base: number; width: number; active: boolean } | null>(null)
  const moved = useRef(false)
  const offset = drag ?? (open ? OPEN : 0)

  const down = (e: PointerEvent<HTMLDivElement>) => {
    moved.current = false
    if (e.pointerType === 'mouse') return
    start.current = { x: e.clientX, y: e.clientY, base: open ? OPEN : 0, width: e.currentTarget.clientWidth, active: false }
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current
    if (!s) return
    const dx = s.x - e.clientX
    if (!s.active) {
      if (Math.abs(dx) < START || Math.abs(dx) < Math.abs(e.clientY - s.y)) return
      s.active = true
      moved.current = true
    }
    setDrag(Math.max(0, Math.min(s.width, s.base + dx)))
  }
  const finish = (cancelled: boolean) => {
    const s = start.current
    start.current = null
    if (!s?.active) return
    const at = drag ?? 0
    setDrag(null)
    if (!cancelled && at > s.width * 0.6) { onOpenChange(false); onFull() }
    else onOpenChange(at > OPEN / 2)
  }
  return (
    <div className="relative overflow-hidden rounded-lg">
      {offset > 0 ? <div className="absolute inset-y-0 right-0 flex overflow-hidden rounded-r-lg" style={{ width: Math.max(OPEN, offset) }}>{actions}</div> : null}
      <div
        data-testid="swipe-row"
        className={`relative touch-pan-y bg-surface ${drag === null ? 'transition-transform duration-200' : ''}`}
        style={offset > 0 ? { transform: `translateX(${String(-offset)}px)` } : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => { finish(false) }}
        onPointerCancel={() => { finish(true) }}
        onClickCapture={(e) => {
          // после смахивания (и по открытой строке) нажатие не открывает переписку, а только закрывает кнопки
          if (moved.current) { moved.current = false; e.preventDefault(); e.stopPropagation(); return }
          if (open) { e.preventDefault(); e.stopPropagation(); onOpenChange(false) }
        }}
      >
        {children}
      </div>
    </div>
  )
}
