import { useTranslation } from 'react-i18next'
import { Badge } from '../../shared/ui/Badge'
import type { EcpRole } from './types'

/** Личность подтверждена ЭЦП. Ключ сотрудника выделен: за компанию мог зарегистрироваться не руководитель. */
export function EcpBadge({ role }: { role?: EcpRole }) {
  const { t } = useTranslation()
  return role ? <Badge tone={role === 'employee' ? 'info' : 'success'}>{t(`platform.contacts.ecpRole.${role}`)}</Badge> : null
}
