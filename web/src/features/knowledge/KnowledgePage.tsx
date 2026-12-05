import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useFormat } from '../../shared/format/useFormat'
import { codecs, useUrlState } from '../../shared/hooks/useUrlState'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card } from '../../shared/ui/Card'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Drawer } from '../../shared/ui/Drawer'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Library, Pencil, Plus, Trash2 } from '../../shared/ui/icons'
import { PageHeader } from '../../shared/ui/PageHeader'
import { Pagination } from '../../shared/ui/Pagination'
import { Spinner } from '../../shared/ui/Spinner'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { ArticleDialog } from './ArticleDialog'
import { useArticle, useArticles, useCategories, useDeleteArticle } from './hooks'
import { useCanWrite } from '../../shared/auth/useCanWrite'

const SCHEMA = {
  q: codecs.string(''),
  category: codecs.string(''),
  none: codecs.flag(),
  page: codecs.positiveInt(1),
  a: codecs.id(),
}
const PAGE_SIZE = 50

function ArticleView({ id, categories, onClose, onDeleted }: { id: number; categories: string[]; onClose: () => void; onDeleted: () => void }) {
  const { t } = useTranslation()
  const { dateTime } = useFormat()
  const query = useArticle(id)
  const remove = useDeleteArticle()
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const article = query.data
  return (
    <Drawer open width="max-w-3xl" title={article?.title ?? t('knowledge.article')} onClose={onClose}>
      {query.isPending ? <Spinner label={t('common.loading')} /> : null}
      {query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : null}
      {article ? (
        <article className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {article.category ? <Badge tone="info">{article.category}</Badge> : null}
              <span>{t('knowledge.updated', { when: dateTime(article.updated_at), who: article.updated_by_name ?? article.author_name ?? '—' })}</span>
            </div>
            <span className="flex items-center gap-1">
              <WriteButton permission="knowledge.update" variant="ghost" icon={Pencil} onClick={() => { setEditing(true) }}>{t('common.edit')}</WriteButton>
              <WriteButton permission="knowledge.delete" variant="dangerGhost" icon={Trash2} aria-label={t('knowledge.deleteNamed', { name: article.title })} onClick={() => { setConfirm(true) }} />
            </span>
          </div>
          {article.body ? <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{article.body}</div> : <p className="text-sm text-muted">{t('knowledge.noBody')}</p>}
        </article>
      ) : null}
      {editing && article ? <ArticleDialog article={article} categories={categories} onClose={() => { setEditing(false) }} onSaved={() => { setEditing(false) }} /> : null}
      <ConfirmDialog
        open={confirm}
        danger
        title={t('knowledge.deleteTitle')}
        message={t('knowledge.deleteMessage', { name: article?.title ?? '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { remove.mutate(id, { onSuccess: () => { setConfirm(false); onDeleted() } }) }}
        onCancel={() => { setConfirm(false); remove.reset() }}
      />
    </Drawer>
  )
}

/** База знаний: статьи компании (инструкции, регламенты, ответы на частые вопросы) с поиском и категориями. */
export function KnowledgePage() {
  const { t } = useTranslation()
  const { date } = useFormat()
  const [state, setState] = useUrlState(SCHEMA, { pageKey: 'page' })
  const canCreate = useCanWrite('knowledge.create')
  const [creating, setCreating] = useState<number | null>(null)
  const list = useArticles({ q: state.q, category: state.category, uncategorized: state.none, page: state.page })
  const cats = useCategories()
  const categories = (cats.data ?? []).map((c) => c.name)
  const rows = list.data?.results ?? []
  const filtered = state.q !== '' || state.category !== '' || state.none
  const total = (cats.data ?? []).reduce((sum, c) => sum + c.count, 0)
  const pick = (patch: { category?: string; none?: boolean }) => { setState({ category: '', none: false, ...patch }) }
  return (
    <div className="space-y-3">
      <PageHeader
        icon={Library}
        title={t('nav.knowledge')}
        hint="knowledge"
        actions={<WriteButton permission="knowledge.create" variant="primary" icon={Plus} onClick={() => { setCreating(Date.now()) }}>{t('knowledge.create')}</WriteButton>}
      />
      <div className="flex flex-wrap items-center gap-2">
        <TextField
          type="search"
          label={t('knowledge.search')}
          hideLabel
          placeholder={t('knowledge.searchPlaceholder')}
          value={state.q}
          onChange={(e) => { setState({ q: e.target.value }, { replace: true }) }}
        />
      </div>
      {cats.data && cats.data.length > 0 ? (
        <div role="group" aria-label={t('knowledge.categories')} className="flex flex-wrap gap-1.5">
          <CategoryChip active={state.category === '' && !state.none} onClick={() => { pick({}) }}>{t('knowledge.allCategories')} · {total}</CategoryChip>
          {cats.data.map((c) => (
            <CategoryChip
              key={c.name || '__none'}
              active={c.name === '' ? state.none : state.category === c.name}
              onClick={() => { pick(c.name === '' ? { none: true } : { category: c.name }) }}
            >
              {c.name || t('knowledge.uncategorized')} · {c.count}
            </CategoryChip>
          ))}
        </div>
      ) : null}
      {list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : null}
      <Card>
        {list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
        {list.data && rows.length === 0 ? (
          <EmptyState icon={Library} title={filtered ? t('knowledge.nothingFound') : t('knowledge.empty')} hint={filtered ? t('knowledge.nothingFoundHint') : t('knowledge.emptyHint')}>
            {!filtered && canCreate ? <Button variant="primary" icon={Plus} onClick={() => { setCreating(Date.now()) }}>{t('knowledge.create')}</Button> : null}
          </EmptyState>
        ) : null}
        {rows.length > 0 ? (
          <ul className="divide-y divide-line">
            {rows.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => { setState({ a: a.id }) }} className="block w-full space-y-1 px-4 py-3 text-left hover:bg-surface-2">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.title}</span>
                    {a.category ? <Badge tone="info">{a.category}</Badge> : null}
                  </span>
                  {a.excerpt ? <span className="line-clamp-2 block text-sm text-muted">{a.excerpt}</span> : null}
                  <span className="block text-xs text-muted">{t('knowledge.updatedShort', { date: date(a.updated_at), who: a.updated_by_name ?? a.author_name ?? '—' })}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
      <Pagination page={state.page} pageSize={PAGE_SIZE} count={list.data?.count ?? 0} onPage={(page) => { setState({ page }) }} />
      {state.a !== null ? (
        <ArticleView key={state.a} id={state.a} categories={categories} onClose={() => { setState({ a: null }) }} onDeleted={() => { setState({ a: null }) }} />
      ) : null}
      {creating !== null ? (
        <ArticleDialog key={creating} article={null} categories={categories} onClose={() => { setCreating(null) }} onSaved={(id) => { setCreating(null); setState({ a: id }) }} />
      ) : null}
    </div>
  )
}

function CategoryChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button variant={active ? 'primary' : 'secondary'} aria-pressed={active} onClick={onClick}>{children}</Button>
  )
}
