import { useTranslation } from 'react-i18next'
import { ContractsPanel } from '../../contracts/ContractsPanel'
import type { PartyOwner } from '../../contracts/types'
import { EntityDocuments } from '../../documents/EntityDocuments'
import { IssueDocumentButton } from '../../documents/IssueDocumentButton'
import type { Party } from '../types'

/**
 * Вкладка «Документы» контрагента: документы карточки (договоры, соглашения, сканы - со значками скачать, просмотр,
 * пересоздать по шаблону, меню) и, у клиента, документы, выданные по его заказам и рейсам.
 */
export function PartyDocumentsPanel({ owner, party }: { owner: PartyOwner; party: Party }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4">
      <ContractsPanel owner={owner} />
      {owner.kind === 'client' ? (
        <EntityDocuments
          source={{ client: party.id, without_order_docs: true }}
          hint={t('parties.documentsHint')}
          actions={<IssueDocumentButton kind="contract" source={{ client: party.id }} label={t('documents.kind.contract')} />}
        />
      ) : null}
    </div>
  )
}
