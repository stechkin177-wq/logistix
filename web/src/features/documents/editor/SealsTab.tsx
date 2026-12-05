import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { Banner } from '../../../shared/ui/Banner'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { Info, Plus, Stamp, Trash2 } from '../../../shared/ui/icons'
import { TextField } from '../../../shared/ui/TextField'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { deleteSeal, patchSeal, sealImage, uploadSeal, type SealFields } from '../api'
import type { Seal } from '../types'

export const SEAL_MAX_BYTES = 1024 * 1024
const SEAL_TYPES = ['image/png', 'image/jpeg', 'image/webp']

function SealPicture({ templateId, seal }: { templateId: number; seal: Seal }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    let url: string | null = null
    sealImage(templateId, seal.id, ctrl.signal)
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
  }, [templateId, seal.id])
  return (
    <div className="flex size-20 shrink-0 items-center justify-center rounded-control border border-line bg-[repeating-conic-gradient(#f1f5f9_0_25%,#fff_0_50%)] bg-[length:12px_12px]">
      {src ? <img src={src} alt={seal.name} className="max-h-full max-w-full object-contain" /> : <Stamp className="size-6 text-muted" aria-hidden="true" />}
    </div>
  )
}

function SealRow({
  templateId, seal, readOnly, onSaved, onDelete, onError,
}: {
  templateId: number
  seal: Seal
  readOnly: boolean
  onSaved: (seal: Seal) => void
  onDelete: (seal: Seal) => void
  onError: (message: string) => void
}) {
  const { t } = useTranslation()
  const [form, setForm] = useState({ name: seal.name, x_mm: String(seal.x_mm), y_mm: String(seal.y_mm), width_mm: String(seal.width_mm) })
  const commit = (patch: Partial<SealFields>) => {
    const changed = Object.entries(patch).some(([k, v]) => seal[k as keyof Seal] !== v)
    if (!changed) return
    onError('')
    patchSeal(templateId, seal.id, patch).then(onSaved, (e: unknown) => { onError(errorMessage(e, t)) })
  }
  const num = (key: 'x_mm' | 'y_mm' | 'width_mm') => (
    <TextField
      type="number"
      min={0}
      step={1}
      label={t(`documents.editor.seal_${key}`)}
      value={form[key]}
      disabled={readOnly}
      onChange={(e) => { setForm({ ...form, [key]: e.target.value }) }}
      onBlur={() => {
        const n = Number(form[key])
        if (Number.isFinite(n) && n >= 0) commit({ [key]: n })
      }}
    />
  )
  return (
    <li className="flex flex-wrap items-start gap-4 rounded-card border border-line p-3">
      <SealPicture templateId={templateId} seal={seal} />
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 md:grid-cols-4">
        <TextField
          label={t('documents.editor.sealName')}
          fieldClassName="col-span-2 md:col-span-4"
          value={form.name}
          disabled={readOnly}
          onChange={(e) => { setForm({ ...form, name: e.target.value }) }}
          onBlur={() => { if (form.name.trim()) commit({ name: form.name.trim() }) }}
        />
        {num('x_mm')}
        {num('y_mm')}
        {num('width_mm')}
        <div className="col-span-2 md:col-span-4">
          <Checkbox
            label={t('documents.editor.sealDefault')}
            checked={seal.enabled_default}
            disabled={readOnly}
            onChange={(e) => { commit({ enabled_default: e.target.checked }) }}
          />
        </div>
      </div>
      <WriteButton
        permission="documents.update"
        variant="dangerGhost"
        icon={Trash2}
        aria-label={t('documents.editor.sealDeleteNamed', { name: seal.name })}
        onClick={() => { onDelete(seal) }}
      >
        <span className="sr-only">{t('common.delete')}</span>
      </WriteButton>
    </li>
  )
}

/** Вкладка «Печати»: PNG с прозрачным фоном, положение на листе в мм от левого верхнего угла. */
export function SealsTab({
  templateId, seals, onChange, readOnly,
}: {
  templateId: number
  seals: Seal[]
  onChange: (seals: Seal[]) => void
  readOnly: boolean
}) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<Seal | null>(null)

  const upload = async (file: File | undefined) => {
    if (!file) return
    setError('')
    if (!SEAL_TYPES.includes(file.type)) { setError(t('documents.editor.sealBadType')); return }
    if (file.size > SEAL_MAX_BYTES) { setError(t('documents.editor.sealTooLarge')); return }
    setBusy(true)
    try {
      const name = file.name.replace(/\.[^.]+$/, '') || t('documents.editor.sealDefaultName')
      const seal = await uploadSeal(templateId, file, { name, x_mm: 120, y_mm: 230, width_mm: 40, enabled_default: true })
      onChange([...seals, seal])
    } catch (e) {
      setError(errorMessage(e, t))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (seal: Seal) => {
    setBusy(true)
    try {
      await deleteSeal(templateId, seal.id)
      onChange(seals.filter((s) => s.id !== seal.id))
      setRemoving(null)
    } catch (e) {
      setError(errorMessage(e, t))
      setRemoving(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-3 rounded-card border border-line bg-surface-2/60 p-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">{t('documents.editor.sealsTitle')}</p>
          <p className="text-muted">{t('documents.editor.sealsHint')}</p>
        </div>
      </div>
      {error ? <Banner kind="error">{error}</Banner> : null}
      {seals.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-10 text-center">
          <Stamp className="size-8 text-muted" aria-hidden="true" />
          <p className="font-medium">{t('documents.editor.sealsEmpty')}</p>
          <p className="text-sm text-muted">{t('documents.editor.sealsEmptyHint')}</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {seals.map((seal) => (
            <SealRow
              key={seal.id}
              templateId={templateId}
              seal={seal}
              readOnly={readOnly}
              onError={setError}
              onSaved={(next) => { onChange(seals.map((s) => (s.id === next.id ? next : s))) }}
              onDelete={setRemoving}
            />
          ))}
        </ul>
      )}
      <WriteButton permission="documents.update" icon={Plus} disabled={busy} onClick={() => { input.current?.click() }}>
        {t('documents.editor.sealAdd')}
      </WriteButton>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('documents.editor.sealFile')}
        onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }}
      />
      <ConfirmDialog
        open={removing !== null}
        title={t('documents.editor.sealDeleteTitle')}
        message={t('documents.editor.sealDeleteMessage', { name: removing?.name ?? '' })}
        confirmLabel={t('common.delete')}
        danger
        busy={busy}
        onCancel={() => { setRemoving(null) }}
        onConfirm={() => { if (removing) void remove(removing) }}
      />
    </div>
  )
}
