import { useTranslation } from 'react-i18next'
import { MyListings } from '../board/MyListings'

/** «Готов к погрузке» в кармане одиночки: публикация свободной машины для экспедиторов. */
export function BoardPage() {
  const { t } = useTranslation()
  return (
    <div className="space-y-3">
      <h1 className="text-lg font-semibold">{t('board.pocketTitle')}</h1>
      <MyListings />
    </div>
  )
}
