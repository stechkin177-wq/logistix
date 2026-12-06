import { useEffect, useState } from 'react'
import { Users } from '../../shared/ui/icons'
import { UserRound } from './icons'

const SIZES = {
  sm: { box: 'size-6', icon: 'size-3.5' },
  md: { box: 'size-9', icon: 'size-[18px]' },
  lg: { box: 'size-12', icon: 'size-6' },
  xl: { box: 'size-16', icon: 'size-8' },
} as const

/** Круглый значок разговора: картинка группы или стандартная иконка (группа / человек). */
export function Avatar({ kind, src, size = 'md' }: { kind: 'direct' | 'group'; src?: string; size?: keyof typeof SIZES }) {
  const s = SIZES[size]
  const Icon = kind === 'group' ? Users : UserRound
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-surface-2 text-muted ring-1 ring-line/60 ${s.box}`}>
      {src ? <img src={src} alt="" className="size-full object-cover" /> : <Icon className={s.icon} />}
    </span>
  )
}

/** true через кадр после появления: переход «из прозрачного» без файла keyframes. */
export function useEntered(): boolean {
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => { setEntered(true) })
    return () => { cancelAnimationFrame(id) }
  }, [])
  return entered
}
