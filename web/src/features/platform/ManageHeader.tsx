import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '../../shared/ui/PageHeader'
import { CreditCard, History, Landmark, Phone, Radar, Send, UserPlus, Users } from '../../shared/ui/icons'

export type ManageTab = 'companies' | 'plans' | 'history' | 'telegram' | 'contacts' | 'signup' | 'board' | 'seats'

const ICONS = { companies: Landmark, plans: CreditCard, history: History, telegram: Send, contacts: Phone, signup: UserPlus, board: Radar, seats: Users } as const

/** Шапка страницы управления платформой: название раздела (сами разделы - в левой панели). */
export function ManageHeader({ active, actions }: { active: ManageTab; actions?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <PageHeader icon={ICONS[active]} title={t(`platform.manage.tabs.${active}`)} actions={actions} />
  )
}
