import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createArticle, deleteArticle, getArticle, listArticles, listCategories, updateArticle, type ArticleFilters } from './api'
import type { ArticleForm } from './types'

const KEY = ['knowledge'] as const

export const useArticles = (f: ArticleFilters) =>
  useQuery({ queryKey: [...KEY, 'list', f], queryFn: ({ signal }) => listArticles(f, signal), placeholderData: keepPreviousData })
export const useCategories = () => useQuery({ queryKey: [...KEY, 'categories'], queryFn: ({ signal }) => listCategories(signal) })
export const useArticle = (id: number | null) =>
  useQuery({ queryKey: [...KEY, 'item', id], queryFn: ({ signal }) => getArticle(id ?? 0, signal), enabled: id !== null })

function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: KEY })
}

export function useCreateArticle() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.knowledge.created' }, mutationFn: createArticle, onSuccess: invalidate })
}
export function useUpdateArticle() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.knowledge.saved' }, mutationFn: ({ id, body }: { id: number; body: Partial<ArticleForm> }) => updateArticle(id, body), onSuccess: invalidate })
}
export function useDeleteArticle() {
  const invalidate = useInvalidate()
  return useMutation({ meta: { toast: 'toasts.knowledge.deleted' }, mutationFn: deleteArticle, onSuccess: invalidate })
}
