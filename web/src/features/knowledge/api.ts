import { api } from '../../shared/api/client'
import type { Paginated } from '../../shared/ui/Pagination'
import type { Article, ArticleForm, ArticleRow, CategoryCount } from './types'

const BASE = '/knowledge/articles/'

export interface ArticleFilters { q: string; category: string; uncategorized: boolean; page: number }

export const listArticles = (f: ArticleFilters, signal?: AbortSignal) =>
  api.get<Paginated<ArticleRow>>(BASE, { q: f.q || undefined, category: f.category || undefined, uncategorized: f.uncategorized ? 1 : undefined, page: f.page }, { signal })
export const listCategories = (signal?: AbortSignal) => api.get<CategoryCount[]>(`${BASE}categories/`, undefined, { signal })
export const getArticle = (id: number, signal?: AbortSignal) => api.get<Article>(`${BASE}${String(id)}/`, undefined, { signal })
export const createArticle = (body: ArticleForm) => api.post<Article>(BASE, body)
export const updateArticle = (id: number, body: Partial<ArticleForm>) => api.patch<Article>(`${BASE}${String(id)}/`, body)
export const deleteArticle = (id: number) => api.delete(`${BASE}${String(id)}/`)
