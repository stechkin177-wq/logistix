import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useSession } from '../auth/useSession'

export interface CompanyUser {
  /** id членства (адрес /users/{id}/). */
  id: number
  role: number | null
  role_name: string | null
  department: number | null
  /** Отделы сотрудника (состав отдела = сотрудники с этим отделом). */
  departments?: number[]
  position: number | null
  position_name: string | null
  contact_phone: string
  orders_scope: 'all' | 'departments'
  default_legal_entity: number | null
  /** Последний вход в эту компанию (ISO), null - не входил. */
  last_login: string | null
  /** Это текущий пользователь. */
  is_me: boolean
  /** id пользователя (поля manager/forwarder заказа), а не членства. */
  user_id: number
  full_name: string
  email: string | null
  phone: string | null
  is_active: boolean
  /** Приглашён по ссылке и ещё не задал пароль. */
  invite_pending?: boolean
}

export const userLabel = (u: CompanyUser): string => u.full_name || u.email || u.phone || `#${String(u.user_id)}`

/** Сотрудники компании (GET /users/ требует users.view; без права запрос не отправляется). */
export function useUsersQuery() {
  const { hasPermission, session } = useSession()
  const allowed = hasPermission('users.view')
  const query = useQuery({
    queryKey: ['users', 'list'],
    queryFn: ({ signal }) => api.get<CompanyUser[]>('/users/', undefined, { signal }),
    enabled: allowed && session !== undefined,
    staleTime: 60_000,
  })
  return { ...query, allowed }
}

export function useUsers() {
  const query = useUsersQuery()
  return { users: query.data ?? [], allowed: query.allowed, isLoading: query.isPending && query.allowed }
}
