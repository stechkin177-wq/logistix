import { ContractsPanel } from '../../contracts/ContractsPanel'
import type { PartyOwner } from '../../contracts/types'
import type { Party } from '../types'

/**
 * Вкладка «Документы» контрагента: документы карточки (договоры, соглашения, сканы - со значками скачать, просмотр,
 * пересоздать по шаблону, править содержимое, меню). У перевозчика документ создаётся только файлом.
 */
export function PartyDocumentsPanel({ owner }: { owner: PartyOwner; party: Party }) {
  return <ContractsPanel owner={owner} />
}
