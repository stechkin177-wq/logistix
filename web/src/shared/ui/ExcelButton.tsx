import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, errorMessage } from '../api/errors'
import { safeFilename } from '../api/filename'
import { saveBlob } from '../api/saveBlob'
import { Banner } from './Banner'
import { Button } from './Button'

interface Props {
  /** Запрос выгрузки: сервер отдаёт .xlsx с текущими фильтрами списка. */
  download: () => Promise<{ blob: Blob; filename: string | null }>
  fallbackName: string
}

/** Кнопка «Excel» для списков: качает файл и показывает ошибку выгрузки рядом. */
export function ExcelButton({ download, fallbackName }: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const { blob, filename } = await download()
      saveBlob(blob, safeFilename(filename, fallbackName))
    } catch (e) {
      setError(e instanceof ApiError && e.status === 400 && e.detail ? e.detail : errorMessage(e, t))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button onClick={() => void run()} disabled={busy}>{busy ? t('orders.exporting') : t('orders.excel')}</Button>
      {error ? <Banner kind="error">{error}</Banner> : null}
    </>
  )
}
