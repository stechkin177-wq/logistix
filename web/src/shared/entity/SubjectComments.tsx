import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '../api/client'
import { errorMessage } from '../api/errors'
import { useSession } from '../auth/useSession'
import type { Paginated } from '../ui/Pagination'
import { EntityComments } from './EntityComments'

/** Карточки, к которым пишутся комментарии; раздел прав - в словаре ниже. */
export type CommentSubject = 'order' | 'consignment' | 'trip' | 'client' | 'carrier'

const SECTION: Record<CommentSubject, string> = {
  order: 'orders', consignment: 'consignments', trip: 'trips', client: 'clients', carrier: 'carriers',
}

interface ApiComment {
  id: number
  text: string
  author: number | null
  author_name: string | null
  created_at: string
  can_delete: boolean
}

const path = (kind: CommentSubject, id: number) => `/comments/${kind}/${String(id)}/`

/** Число комментариев карточки для счётчика на вкладке (общий ключ с самой вкладкой). */
export function useCommentsCount(kind: CommentSubject, id: number, enabled = true) {
  return useQuery({
    queryKey: ['comments', kind, id],
    queryFn: ({ signal }) => api.get<Paginated<ApiComment>>(path(kind, id), { page_size: 200 }, { signal }),
    enabled,
    select: (data) => data.count,
  })
}

/** Вкладка «Комментарии» карточки: список (новые сверху), добавление, удаление своих. */
export function SubjectComments({ kind, id }: { kind: CommentSubject; id: number }) {
  const { t } = useTranslation()
  const { hasPermission } = useSession()
  const qc = useQueryClient()
  const key = ['comments', kind, id]
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<Paginated<ApiComment>>(path(kind, id), { page_size: 200 }, { signal }),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: key })
  const add = useMutation({ meta: { toast: 'toasts.comments.added' }, mutationFn: (text: string) => api.post<ApiComment>(path(kind, id), { text }), onSuccess: refresh })
  const remove = useMutation({ meta: { toast: 'toasts.comments.deleted' }, mutationFn: (commentId: number | string) => api.delete(`${path(kind, id)}${String(commentId)}/`), onSuccess: refresh })
  const canWrite = hasPermission(`${SECTION[kind]}.update`)
  const failure = list.isError ? list.error : add.isError ? add.error : remove.isError ? remove.error : null
  return (
    <EntityComments
      comments={(list.data?.results ?? []).map((c) => ({
        id: c.id, author: c.author_name ?? t('entity.systemUser'), created_at: c.created_at, text: c.text, can_delete: c.can_delete,
      }))}
      loading={list.isPending}
      error={failure ? errorMessage(failure, t) : undefined}
      busy={add.isPending}
      onAdd={canWrite ? (text) => add.mutateAsync(text) : undefined}
      onDelete={(commentId) => { remove.mutate(commentId) }}
    />
  )
}
