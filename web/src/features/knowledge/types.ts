export interface ArticleRow {
  id: number
  title: string
  category: string
  excerpt: string
  author_name: string | null
  updated_by_name: string | null
  created_at: string
  updated_at: string
}

export interface Article extends ArticleRow {
  body: string
}

export interface ArticleForm { title: string; category: string; body: string }

export interface CategoryCount { name: string; count: number }

export const MAX_BODY = 50000
