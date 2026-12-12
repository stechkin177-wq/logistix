import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NO_ERRORS, serverErrors, type FormErrors } from '../../shared/forms/serverErrors'
import { useFocusInvalid } from '../../shared/forms/useFocusInvalid'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { FormBanner } from '../../shared/ui/FormBanner'
import { TextArea, TextField } from '../../shared/ui/TextField'
import { useCreateArticle, useUpdateArticle } from './hooks'
import { MAX_BODY, type Article } from './types'

const FIELDS = new Set(['title', 'category', 'body'])

/** Новая статья или правка: заголовок, категория (можно выбрать из существующих или ввести новую), текст. */
export function ArticleDialog({ article, categories, onClose, onSaved }: {
  article: Article | null
  categories: string[]
  onClose: () => void
  onSaved: (id: number) => void
}) {
  const { t } = useTranslation()
  const create = useCreateArticle()
  const update = useUpdateArticle()
  const listId = useId()
  const [title, setTitle] = useState(article?.title ?? '')
  const [category, setCategory] = useState(article?.category ?? '')
  const [body, setBody] = useState(article?.body ?? '')
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const formRef = useRef<HTMLFormElement>(null)
  useFocusInvalid(formRef, errors)
  const busy = create.isPending || update.isPending
  const submit = () => {
    if (!title.trim()) { setErrors({ fields: { title: t('errors.requiredField') }, banner: undefined }); return }
    setErrors(NO_ERRORS)
    const form = { title: title.trim(), category: category.trim(), body }
    const options = {
      onSuccess: (saved: Article) => { onSaved(saved.id) },
      onError: (error: unknown) => { setErrors(serverErrors(error, t, (path) => FIELDS.has(path))) },
    }
    if (article) update.mutate({ id: article.id, body: form }, options)
    else create.mutate(form, options)
  }
  return (
    <Dialog fullOnMobile
      open
      width="max-w-3xl"
      title={article ? t('knowledge.editTitle') : t('knowledge.newTitle')}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={busy}>{busy ? t('common.saving') : t('common.save')}</Button>
        </>
      }
    >
      <form ref={formRef} noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <FormBanner message={errors.banner} />
        <TextField label={t('knowledge.title')} required maxLength={200} value={title} error={errors.fields.title} onChange={(e) => { setTitle(e.target.value) }} />
        <TextField
          label={t('knowledge.category')}
          hint={t('knowledge.categoryHint')}
          maxLength={100}
          list={listId}
          value={category}
          error={errors.fields.category}
          onChange={(e) => { setCategory(e.target.value) }}
        />
        <datalist id={listId}>{categories.filter(Boolean).map((c) => <option key={c} value={c} />)}</datalist>
        <TextArea
          label={t('knowledge.body')}
          hint={t('knowledge.bodyHint')}
          rows={16}
          maxLength={MAX_BODY}
          value={body}
          error={errors.fields.body}
          onChange={(e) => { setBody(e.target.value) }}
        />
      </form>
    </Dialog>
  )
}
