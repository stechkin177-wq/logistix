import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { DeleteButton } from '../../shared/ui/IconButton'
import { deleteInvoiceDoc } from './api'
import { documentName } from './documentName'
import type { IssuedDocument } from './types'

/** Корзина у документа: с подтверждением, документ можно вернуть из «Корзины». Без права documents.delete значка нет. */
export function TrashDocument({ doc, size, onDone }: { doc: IssuedDocument; size?: 'sm' | 'md'; onDone?: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const { hasPermission } = useSession()
  const [open, setOpen] = useState(false)
  const remove = useMutation({
    meta: { toast: 'toasts.documents.trashed', trash: true },
    mutationFn: () => deleteInvoiceDoc(doc.id),
    onSuccess: () => {
      setOpen(false)
      onDone?.()
      for (const key of ['documents', 'order-documents', 'contracts', 'trash']) void qc.invalidateQueries({ queryKey: [key] })
    },
  })
  if (!hasPermission('documents.delete')) return null
  const name = documentName(t, doc)
  return (
    <>
      <DeleteButton size={size} permission="documents.delete" label={t('documents.view.trashNamed', { name })} onClick={() => { remove.reset(); setOpen(true) }} />
      <ConfirmDialog
        open={open}
        title={t('documents.view.trashTitle')}
        message={t('documents.view.trashMessage', { name })}
        confirmLabel={t('documents.view.trash')}
        danger
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onCancel={() => { setOpen(false) }}
        onConfirm={() => { remove.mutate() }}
      />
    </>
  )
}
