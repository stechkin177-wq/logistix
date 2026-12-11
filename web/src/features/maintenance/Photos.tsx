import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Spinner } from '../../shared/ui/Spinner'
import { WriteButton } from '../../shared/ui/WriteButton'
import { Camera } from '../../shared/ui/icons'
import { shrinkImage } from '../ocr/image'
import { PhotoDialog } from '../ocr/ImageViewer'
import { deletePhoto, getPhotoImage, getPhotos, uploadDriverPhoto, uploadPhoto } from './api'
import type { PhotoTarget } from './types'
import { DeleteButton } from '../../shared/ui/IconButton'

const TOO_LARGE = 'image_too_large'

/** Выбор снимка: сжатие на телефоне, затем отправка; ошибки показываются рядом. */
function usePick(send: (blob: Blob, name: string) => Promise<unknown>) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(undefined)
    setBusy(true)
    try {
      const small = await shrinkImage(file)
      await send(small.blob, small.name)
    } catch (e) {
      setError(e instanceof Error && e.message === TOO_LARGE ? t('maintenance.photos.tooLarge') : errorMessage(e, t))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  const field = <input ref={input} type="file" accept="image/jpeg,image/png,image/*" className="sr-only" data-testid="photo-file" aria-label={t('maintenance.photos.add')} onChange={(e) => { void onFile(e.target.files?.[0]) }} />
  return { field, pick: () => { input.current?.click() }, error, busy }
}

/** Фото осмотра или ремонта в офисе: просмотр, добавление и удаление (удаление - fleet.update). */
export function PhotoPanel({ target }: { target: PhotoTarget }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const key = ['maintenance', 'photos', target]
  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => getPhotos(target, signal) })
  const refresh = () => qc.invalidateQueries({ queryKey: key })
  const remove = useMutation({ meta: { toast: 'toasts.maintenance.photoDeleted' }, mutationFn: deletePhoto, onSuccess: refresh })
  const up = usePick(async (blob, name) => { await uploadPhoto(target, blob, name); await refresh() })
  const [open, setOpen] = useState<number | null>(null)
  const rows = list.data?.results ?? []
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t('maintenance.photos.title')}</h3>
        {up.field}
        <WriteButton permission="fleet.update" icon={Camera} disabled={up.busy} onClick={up.pick}>{up.busy ? t('maintenance.photos.adding') : t('maintenance.photos.add')}</WriteButton>
      </div>
      {list.isPending ? <Spinner /> : list.isError ? <Banner kind="error">{errorMessage(list.error, t)}</Banner> : rows.length === 0 ? <p className="text-xs text-muted">{t('maintenance.photos.none')}</p> : (
        <ul className="flex flex-wrap gap-2">
          {rows.map((p, i) => (
            <li key={p.id} className="flex items-center gap-1" data-testid="photo-item">
              <Button onClick={() => { setOpen(p.id) }}>{t('maintenance.photos.open', { n: i + 1 })}</Button>
              <DeleteButton permission="fleet.update" label={t('maintenance.photos.remove')} onClick={() => { remove.mutate(p.id) }} disabled={remove.isPending} />
            </li>
          ))}
        </ul>
      )}
      {up.error ? <Banner kind="error">{up.error}</Banner> : null}
      {remove.isError ? <Banner kind="error">{errorMessage(remove.error, t)}</Banner> : null}
      {open !== null ? <PhotoDialog title={t('maintenance.photos.title')} name={rows.find((p) => p.id === open)?.name ?? ''} queryKey={['maintenance', 'photo-image', open]} load={() => getPhotoImage(open)} onClose={() => { setOpen(null) }} /> : null}
    </div>
  )
}

/** Водитель после отправки осмотра: приложить фото дефекта или одометра. */
export function DriverPhotoAdd({ inspection }: { inspection: number }) {
  const { t } = useTranslation()
  const [count, setCount] = useState(0)
  const up = usePick(async (blob, name) => { await uploadDriverPhoto(inspection, blob, name); setCount((n) => n + 1) })
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">{t('maintenance.photos.driverHint')}</p>
      {up.field}
      <Button icon={Camera} className="w-full" disabled={up.busy} onClick={up.pick}>{up.busy ? t('maintenance.photos.adding') : t('maintenance.photos.add')}</Button>
      {count > 0 ? <p className="text-sm" data-testid="photo-count">{t('maintenance.photos.added', { n: count })}</p> : null}
      {up.error ? <Banner kind="error">{up.error}</Banner> : null}
    </div>
  )
}
