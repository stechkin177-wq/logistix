import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { Banner } from '../../shared/ui/Banner'
import { Card, CardHeader } from '../../shared/ui/Card'
import { DateTime } from '../../shared/ui/DateTime'
import { EmptyState } from '../../shared/ui/EmptyState'
import { FileText } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { useDocumentSends } from '../mail/hooks'
import { SendDocumentMail } from '../mail/SendDocumentMail'
import { useIssued } from './hooks'
import { DocumentViewer } from './DocumentViewer'
import { TrashDocument } from './TrashDocument'
import { documentName } from './documentName'
import type { IssuedDocument, IssuedFilters } from './types'

type Source = Pick<IssuedFilters, 'order' | 'trip' | 'client' | 'without_order_docs'>

/** Документы, выданные по записи (заказ, рейс, клиент): короткие строки с окном просмотра и кнопки выдачи нового. */
export function EntityDocuments({ source, actions, hint }: { source: Source; actions?: ReactNode; hint?: string }) {
  const { t } = useTranslation()
  const { hasPermission, hasModule } = useSession()
  const canList = hasModule('documents') && hasPermission('documents.view')
  const list = useIssued({ ...source, kind: '', date_from: '', date_to: '', search: '', page: 1, pageSize: 50 }, canList)
  const [viewing, setViewing] = useState<IssuedDocument | null>(null)
  const rows = list.data?.results ?? []
  const sends = useDocumentSends(rows.map((d) => d.id))

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader title={t('documents.title')} hint={hint} actions={actions} />
        {!canList ? <EmptyState icon={FileText} title={t('documents.entityNoList')} /> : null}
        {canList && list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
        {canList && list.isError ? <div className="p-4"><Banner kind="error">{errorMessage(list.error, t)}</Banner></div> : null}
        {canList && list.data && rows.length === 0 ? <EmptyState icon={FileText} title={t('documents.entityEmpty')} hint={t('documents.entityEmptyHint')} /> : null}
        {rows.length > 0 ? (
          <ul className="divide-y divide-line text-sm">
            {rows.map((doc) => (
              <li key={doc.id} className="flex items-center gap-2 px-4 py-1.5 transition-colors hover:bg-surface-2">
                <button type="button" className="flex min-w-0 grow items-baseline gap-3 text-left" aria-label={t('documents.view.openNamed', { name: documentName(t, doc) })} onClick={() => { setViewing(doc) }}>
                  <span className="shrink-0 text-muted"><DateTime value={doc.issue_date} dateOnly /></span>
                  <span className="truncate font-medium">{t(`documents.kind.${doc.kind}`)}</span>
                  {doc.party || doc.client ? <span className="truncate text-muted max-sm:hidden">{doc.party || doc.client?.name}</span> : null}
                </button>
                <span className="flex shrink-0 items-center gap-0.5"><SendDocumentMail doc={doc} sentAt={sends.data?.[String(doc.id)]} /><TrashDocument doc={doc} size="sm" /></span>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
      {viewing ? <DocumentViewer key={viewing.id} doc={viewing} onClose={() => { setViewing(null) }} /> : null}
    </div>
  )
}
