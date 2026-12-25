import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { LucideIcon } from '../shared/ui/icons'

export interface MenuTile { key: string; label: string; to: string; icon?: LucideIcon; badge?: ReactNode }

/** Крупная цветная плитка меню: главный раздел с коротким итогом («3 в работе»). */
function BigTile({ tile, note, tone }: { tile: MenuTile; note?: string; tone: string }) {
  const Icon = tile.icon
  return (
    <Link to={tile.to} className={`relative flex h-28 min-w-0 flex-1 flex-col justify-between overflow-hidden rounded-2xl p-3.5 text-white shadow-card active:scale-[.98] ${tone}`}>
      {Icon ? <Icon className="size-6" aria-hidden="true" /> : null}
      <span className="relative min-w-0">
        <span className="block truncate text-base font-bold leading-tight">{tile.label}</span>
        {note ? <span className="block truncate text-[13px] text-white/85">{note}</span> : null}
      </span>
      {Icon ? <Icon className="absolute -bottom-4 -right-3 size-24 opacity-15" aria-hidden="true" /> : null}
    </Link>
  )
}

/** Меню на телефоне: два главных раздела крупно, остальные белыми плитками по три, служебные внизу по два. */
export function MenuTiles({ label, big, tiles, bottom }: { label: string; big: (MenuTile & { note?: string })[]; tiles: MenuTile[]; bottom: MenuTile[] }) {
  return (
    <nav aria-label={label} className="space-y-3">
      {big.length > 0 ? (
        <div className="flex gap-2.5">
          {big.map((b, i) => <BigTile key={b.key} tile={b} note={b.note} tone={i === 0 ? 'bg-brand-700' : 'bg-[#0b1430] dark:bg-[#1b2950]'} />)}
        </div>
      ) : null}
      {tiles.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2.5">
          {tiles.map((tile) => {
            const Icon = tile.icon
            return (
              <li key={tile.key} className="min-w-0">
                <Link to={tile.to} className="relative flex h-[4.75rem] flex-col items-center justify-center gap-2 rounded-2xl border border-line bg-surface px-1 text-ink shadow-card active:scale-[.98]">
                  {Icon ? <Icon className="size-6" strokeWidth={1.8} aria-hidden="true" /> : null}
                  <span className="max-w-full truncate text-xs font-medium">{tile.label}</span>
                  {tile.badge ? <span className="absolute right-1.5 top-1.5">{tile.badge}</span> : null}
                </Link>
              </li>
            )
          })}
        </ul>
      ) : null}
      {bottom.length > 0 ? (
        <div className="flex gap-2.5">
          {bottom.map((b) => {
            const Icon = b.icon
            return (
              <Link key={b.key} to={b.to} className="flex h-12 min-w-0 flex-1 items-center justify-center gap-2.5 rounded-2xl border border-line bg-surface text-sm font-medium text-ink shadow-card active:scale-[.98]">
                {Icon ? <Icon className="size-5" strokeWidth={1.8} aria-hidden="true" /> : null}
                <span className="truncate">{b.label}</span>
              </Link>
            )
          })}
        </div>
      ) : null}
    </nav>
  )
}
