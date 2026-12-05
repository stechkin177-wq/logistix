import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../../shared/api/errors'
import { Badge } from '../../../shared/ui/Badge'
import { Banner } from '../../../shared/ui/Banner'
import { ConfirmDialog } from '../../../shared/ui/ConfirmDialog'
import { DateTime } from '../../../shared/ui/DateTime'
import { History, RotateCcw } from '../../../shared/ui/icons'
import { Spinner } from '../../../shared/ui/Spinner'
import { WriteButton } from '../../../shared/ui/WriteButton'
import { useResetTemplate, useRestoreVersion, useVersions } from '../hooks'
import type { DocTemplateDetail, TemplateVersion } from '../types'

/** Вкладка «История»: снимок перед каждым сохранением; любую версию можно вернуть (станет новой версией). */
export function HistoryTab({
  templateId, dirty, onRestored,
}: {
  templateId: number
  dirty: boolean
  onRestored: (template: DocTemplateDetail, notice: string) => void
}) {
  const { t } = useTranslation()
  const versions = useVersions(templateId)
  const restore = useRestoreVersion()
  const reset = useResetTemplate()
  const [target, setTarget] = useState<TemplateVersion | 'starter' | null>(null)
  const rows = versions.data ?? []
  const busy = restore.isPending || reset.isPending
  const error = restore.isError ? errorMessage(restore.error, t) : reset.isError ? errorMessage(reset.error, t) : undefined

  const confirm = () => {
    if (target === null) return
    if (target === 'starter') {
      reset.mutate(templateId, { onSuccess: (tpl) => { setTarget(null); onRestored(tpl, t('documents.editor.resetDone')) } })
      return
    }
    restore.mutate(
      { id: templateId, number: target.number },
      { onSuccess: (tpl) => { setTarget(null); onRestored(tpl, t('documents.editor.restored', { number: target.number })) } },
    )
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t('documents.editor.historyHint')}</p>
      {versions.isError ? <Banner kind="error">{errorMessage(versions.error, t)}</Banner> : null}
      {versions.isPending ? <Spinner label={t('common.loading')} /> : null}
      {versions.data && rows.length === 0 ? (
        <div className="flex flex-col items-center gap-1 py-10 text-center">
          <History className="size-8 text-muted" aria-hidden="true" />
          <p className="font-medium">{t('documents.editor.historyEmpty')}</p>
          <p className="text-sm text-muted">{t('documents.editor.historyEmptyHint')}</p>
        </div>
      ) : null}
      {rows.length > 0 ? (
        <ul className="divide-y divide-line rounded-card border border-line">
          {rows.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
              <span className="font-medium">{t('documents.editor.versionNumber', { number: v.number })}</span>
              {v.is_current ? <Badge tone="success">{t('documents.editor.versionCurrent')}</Badge> : null}
              {v.is_starter ? <Badge tone="neutral">{t('documents.editor.versionStarter')}</Badge> : null}
              <span className="text-muted"><DateTime value={v.created_at} /></span>
              {v.created_by ? <span className="text-muted">{v.created_by.full_name}</span> : null}
              {v.summary ? <span className="w-full text-xs text-muted">{v.summary}</span> : null}
              {!v.is_current ? (
                <WriteButton
                  permission="documents.update"
                  variant="ghost"
                  icon={RotateCcw}
                  className="ml-auto"
                  aria-label={t('documents.editor.restoreNamed', { number: v.number })}
                  onClick={() => { setTarget(v) }}
                >
                  {t('documents.editor.restore')}
                </WriteButton>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <WriteButton permission="documents.update" icon={RotateCcw} onClick={() => { setTarget('starter') }}>
        {t('documents.editor.resetStarter')}
      </WriteButton>
      <ConfirmDialog
        open={target !== null}
        title={target === 'starter' ? t('documents.editor.resetTitle') : t('documents.editor.restoreTitle')}
        message={[
          target === 'starter' ? t('documents.editor.resetMessage') : t('documents.editor.restoreMessage', { number: target?.number ?? '' }),
          dirty ? t('documents.editor.restoreDirty') : '',
        ].filter(Boolean).join(' ')}
        confirmLabel={target === 'starter' ? t('documents.editor.resetStarter') : t('documents.editor.restore')}
        busy={busy}
        error={error}
        onCancel={() => { setTarget(null); restore.reset(); reset.reset() }}
        onConfirm={confirm}
      />
    </div>
  )
}
