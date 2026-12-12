import { useTranslation } from 'react-i18next'

/** Серая подпись для пустого значения справочника в таблице: «Не указан» и подобные (вместо прочерка). */
export function NotSet({ kind = 'specified' }: { kind?: 'specified' | 'assigned' | 'selected' }) {
  const { t } = useTranslation()
  const key = kind === 'assigned' ? 'common.notAssigned' : kind === 'selected' ? 'common.notSelected' : 'common.notSpecified'
  return <span className="text-muted">{t(key)}</span>
}
