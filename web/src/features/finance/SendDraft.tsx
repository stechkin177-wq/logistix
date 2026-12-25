import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, errorMessage } from '../../shared/api/errors'
import { useSession } from '../../shared/auth/useSession'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { useMailStatus } from '../mail/hooks'
import { useIssueInvoice } from './hooks'
import { SendInvoiceDialog } from './InvoiceActions'
import { invoiceTotals } from './invoiceMath'
import { OverrideDialog } from './OverrideDialog'
import { useShortMoney } from './profit'
import type { Invoice } from './types'

/**
 * Отправка подготовленного счёта: подтверждение, выставление (счёт получает номер и дату) и сразу письмо клиенту.
 * Без почты или модуля документов счёт только выставляется - об этом сказано в подтверждении.
 */
export function SendDraft({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  const { t } = useTranslation()
  const short = useShortMoney()
  const { hasModule, hasPermission } = useSession()
  const mail = useMailStatus()
  const issue = useIssueInvoice()
  const [issued, setIssued] = useState<Invoice | null>(null)
  const [override, setOverride] = useState(false)
  const canMail = invoice.direction === 'out' && mail.allowed && mail.configured && hasModule('documents') && hasPermission('documents.create')
  const run = (reason?: string) => {
    issue.mutate({ id: invoice.id, overrideReason: reason }, {
      onSuccess: (saved) => { if (canMail) setIssued(saved); else onClose() },
      onError: (e) => { if (e instanceof ApiError && e.code === 'credit_limit_exceeded' && !reason) { issue.reset(); setOverride(true) } },
    })
  }
  if (issued) return <SendInvoiceDialog invoice={issued} onClose={onClose} />
  if (override) {
    return <OverrideDialog canOverride={hasPermission('finance.override_limit')} busy={issue.isPending} error={issue.isError ? errorMessage(issue.error, t) : undefined} onConfirm={run} onCancel={onClose} />
  }
  return (
    <ConfirmDialog
      open
      title={t(canMail ? 'finance.ready.confirmTitle' : 'finance.ready.issueTitle')}
      message={t(canMail ? 'finance.ready.confirm' : invoice.direction === 'out' ? 'finance.ready.confirmNoMail' : 'finance.ready.confirmIn', { client: invoice.client?.name ?? invoice.carrier?.name ?? '', sum: short(invoiceTotals(invoice).gross, invoice.currency.code) })}
      confirmLabel={t(canMail ? 'finance.ready.send' : 'finance.invoices.issue')}
      busy={issue.isPending || mail.loading}
      error={issue.isError ? errorMessage(issue.error, t) : undefined}
      onCancel={onClose}
      onConfirm={() => { run() }}
    />
  )
}
