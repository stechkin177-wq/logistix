import type { ButtonHTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { useWriteBlockReason } from '../auth/useCanWrite'
import { Pencil, Trash2, type LucideIcon } from './icons'

type Tone = 'neutral' | 'danger'

const TONES: Record<Tone, string> = {
  neutral: 'text-muted hover:bg-surface-2 hover:text-ink',
  danger: 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950',
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  icon: LucideIcon
  /** Подсказка при наведении и доступное имя (обязательно: у кнопки нет текста). */
  label: string
  tone?: Tone
  /** Компактная (28 px) - для строк таблицы; обычная - 32 px. */
  size?: 'sm' | 'md'
}

/** Кнопка-значок без рамки (как корзина/карандаш в TransPRO): title и aria-label берутся из label. */
export function IconButton({ icon: Icon, label, tone = 'neutral', size = 'md', className = '', type = 'button', title, ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title ?? label}
      className={`inline-flex shrink-0 items-center justify-center rounded-control max-md:min-h-10 max-md:min-w-10 outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50 ${size === 'sm' ? 'size-7' : 'size-8'} ${TONES[tone]} ${className}`}
      {...rest}
    >
      <Icon className={size === 'sm' ? 'size-4' : 'size-[1.125rem]'} aria-hidden="true" />
    </button>
  )
}

/** Кнопка записи-значок: отключается без права или в режиме «только чтение» (с пояснением в title). Аналог WriteButton. */
export function WriteIconButton({ permission, disabled, title, label, ...rest }: IconButtonProps & { permission?: string }) {
  const { t } = useTranslation()
  const reason = useWriteBlockReason(permission)
  const hint = reason === 'readonly' ? t('readonly.writeDisabled') : reason === 'permission' ? t('common.noPermission') : undefined
  return <IconButton {...rest} label={label} disabled={disabled || reason !== null} title={hint ? `${label}: ${hint}` : title} />
}

type Preset = Omit<IconButtonProps, 'icon' | 'label'> & { label?: string; permission?: string }

/** Красная корзина «Удалить». label по умолчанию - «Удалить»; передавайте «Удалить: имя» для списков. */
export function DeleteButton({ label, permission, ...rest }: Preset) {
  const { t } = useTranslation()
  return <WriteIconButton {...rest} permission={permission} icon={Trash2} tone="danger" label={label ?? t('common.delete')} />
}

/** Карандаш «Изменить». */
export function EditButton({ label, permission, ...rest }: Preset) {
  const { t } = useTranslation()
  return <WriteIconButton {...rest} permission={permission} icon={Pencil} label={label ?? t('common.edit')} />
}
