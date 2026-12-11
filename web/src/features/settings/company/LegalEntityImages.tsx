import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../../../shared/api/client'
import { errorMessage } from '../../../shared/api/errors'
import { Banner } from '../../../shared/ui/Banner'
import { Stamp, Upload } from '../../../shared/ui/icons'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { DeleteButton } from '../../../shared/ui/IconButton'

export type ImageKind = 'stamp' | 'signature' | 'logo'
const KINDS: ImageKind[] = ['stamp', 'signature', 'logo']
/** Как LegalEntityImage.MAX_BYTES на сервере: картинка целиком попадает в снимок выданного документа. */
export const IMAGE_MAX_BYTES = 300 * 1024
const TYPES = ['image/png', 'image/jpeg', 'image/webp']
const BASE = '/company/legal-entities/'

function Picture({ entityId, kind, version, alt }: { entityId: number; kind: ImageKind; version: string; alt: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    let url: string | null = null
    api.download(`${BASE}${entityId}/images/${kind}/`, { v: version }, { signal: ctrl.signal })
      .then(({ blob }) => {
        if (typeof URL.createObjectURL !== 'function') return
        url = URL.createObjectURL(blob)
        setSrc(url)
      })
      .catch(() => undefined)
    return () => {
      ctrl.abort()
      if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
    }
  }, [entityId, kind, version])
  return src ? <img src={src} alt={alt} className="max-h-full max-w-full object-contain" /> : <Stamp className="size-6 text-muted" aria-hidden="true" />
}

function ImageSlot({ entityId, kind, present, version, onChanged }: {
  entityId: number
  kind: ImageKind
  present: boolean
  version: string
  onChanged: () => void
}) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const label = t(`legalEntity.images.${kind}`)
  const save = useMutation({
    meta: { toast: 'toasts.settings.imageUploaded' },
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api.upload(`${BASE}${entityId}/images/${kind}/`, form)
    },
    onSuccess: () => { setError(''); onChanged() },
    onError: (e) => { setError(errorMessage(e, t)) },
  })
  const remove = useMutation({
    meta: { toast: 'toasts.settings.imageDeleted' },
    mutationFn: () => api.delete(`${BASE}${entityId}/images/${kind}/`),
    onSuccess: () => { setError(''); onChanged() },
    onError: (e) => { setError(errorMessage(e, t)) },
  })
  const pick = (file: File | undefined) => {
    if (!file) return
    if (!TYPES.includes(file.type)) { setError(t('legalEntity.images.badType')); return }
    if (file.size > IMAGE_MAX_BYTES) { setError(t('legalEntity.images.tooLarge', { kb: IMAGE_MAX_BYTES / 1024 })); return }
    setError('')
    save.mutate(file)
  }
  const busy = save.isPending || remove.isPending
  return (
    <li className="flex items-start gap-3 rounded-control border border-line p-2">
      <div className="flex size-20 shrink-0 items-center justify-center rounded-control border border-line bg-[repeating-conic-gradient(#f1f5f9_0_25%,#fff_0_50%)] bg-[length:12px_12px]">
        {present ? <Picture entityId={entityId} kind={kind} version={version} alt={label} /> : <Stamp className="size-6 text-muted" aria-hidden="true" />}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted">{t(`legalEntity.images.${kind}Hint`)}</p>
        <div className="flex flex-wrap gap-1">
          <WriteButton permission="company.update" icon={Upload} disabled={busy} onClick={() => { input.current?.click() }}>
            {present ? t('legalEntity.images.replace') : t('legalEntity.images.upload')}
          </WriteButton>
          {present ? (
            <DeleteButton permission="company.update" label={t('legalEntity.images.remove', { name: label })} onClick={() => { remove.mutate() }} disabled={busy} />
          ) : null}
        </div>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-label={t('legalEntity.images.file', { name: label })}
          onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }}
        />
        {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
      </div>
    </li>
  )
}

/** Печать, подпись и логотип юрлица: картинки для документов (метки company.stamp_image и др.). */
export function LegalEntityImages({ entityId, queryKey }: { entityId: number; queryKey: readonly unknown[] }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [version, setVersion] = useState(() => String(Date.now()))
  const query = useQuery({
    queryKey: [...queryKey, 'images', entityId],
    queryFn: ({ signal }) => api.get<{ images: ImageKind[] }>(`${BASE}${entityId}/`, undefined, { signal }),
  })
  const changed = () => {
    setVersion(String(Date.now()))
    void qc.invalidateQueries({ queryKey })
  }
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">{t('legalEntity.images.title')}</legend>
      <p className="text-xs text-muted">{t('legalEntity.images.hint', { kb: IMAGE_MAX_BYTES / 1024 })}</p>
      {query.isError ? <Banner kind="error">{errorMessage(query.error, t)}</Banner> : null}
      <ul className="grid gap-2 sm:grid-cols-3">
        {KINDS.map((kind) => (
          <ImageSlot key={kind} entityId={entityId} kind={kind} present={query.data?.images.includes(kind) ?? false} version={version} onChanged={changed} />
        ))}
      </ul>
    </fieldset>
  )
}
