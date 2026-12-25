import { useTranslation } from 'react-i18next'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Dialog } from '../../shared/ui/Dialog'
import { DocumentViewer } from './DocumentViewer'
import type { IssuedDocument } from './types'

/** «Документ <номер> выдан»: сразу окно просмотра. error - уже переведённая ошибка выдачи (если документ не создан). */
export function IssuedDialog({ doc, error, onClose }: { doc: IssuedDocument | null; error?: string; onClose: () => void }) {
  const { t } = useTranslation()
  if (doc) return <DocumentViewer doc={doc} title={t('documents.issued.issuedTitle', { number: doc.number })} onClose={onClose} />
  return (
    <Dialog open title={t('documents.issued.failedTitle')} onClose={onClose} footer={<Button data-autofocus onClick={onClose}>{t('common.close')}</Button>}>
      {error ? <Banner kind="error">{error}</Banner> : null}
    </Dialog>
  )
}
