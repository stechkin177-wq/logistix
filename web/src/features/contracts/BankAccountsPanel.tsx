import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../../shared/api/errors'
import { selectableValues, useHandbookValues } from '../../shared/handbooks/useHandbook'
import { Badge } from '../../shared/ui/Badge'
import { Banner } from '../../shared/ui/Banner'
import { Button } from '../../shared/ui/Button'
import { Card, CardHeader } from '../../shared/ui/Card'
import { Checkbox } from '../../shared/ui/Checkbox'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { Dialog } from '../../shared/ui/Dialog'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Landmark, Plus } from '../../shared/ui/icons'
import { Spinner } from '../../shared/ui/Spinner'
import { Select } from '../../shared/ui/Select'
import { AddChips, useOptionalFields } from '../parties/components/AddChips'
import { TextField } from '../../shared/ui/TextField'
import { WriteButton } from '../../shared/ui/WriteButton'
import { useAccounts, useDeleteAccount, useSaveAccount } from './hooks'
import { accountPermission, type AccountOwner, type BankAccount } from './types'
import { DeleteButton, EditButton } from '../../shared/ui/IconButton'

interface FormState {
  bank: string
  bank_ref: string
  bic: string
  swift: string
  iban: string
  kbe: string
  currency: string
  transit_account: string
  corr_account: string
  correspondent_bank: string
  note: string
  is_default: boolean
  is_currency_default: boolean
}

function AccountDialog({ owner, account, onClose }: { owner: AccountOwner; account: BankAccount | null; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSaveAccount(owner)
  const banks = useHandbookValues('bank')
  const currencies = useHandbookValues('currency')
  const [form, setForm] = useState<FormState>({
    bank: account?.bank ?? '', bank_ref: account?.bank_ref != null ? String(account.bank_ref) : '', bic: account?.bic ?? '', swift: account?.swift ?? '',
    iban: account?.iban ?? '', kbe: account?.kbe ?? '', currency: account ? account.currency : 'KZT', transit_account: account?.transit_account ?? '',
    corr_account: account?.corr_account ?? '', correspondent_bank: account?.correspondent_bank ?? '', note: account?.note ?? '',
    is_default: account?.is_default ?? false, is_currency_default: account?.is_currency_default ?? false,
  })
  const [local, setLocal] = useState('')
  // реквизиты для международных расчётов скрыты: показываются кнопкой «+», а у заполненных счетов - сразу
  const optional = useOptionalFields(([
    ['transit_account', account?.transit_account], ['bic', account?.bic], ['kbe', account?.kbe], ['correspondent_bank', account?.correspondent_bank],
    ['corr_account', account?.corr_account], ['swift', account?.swift],
  ] as const).filter(([, v]) => (v ?? '') !== '').map(([k]) => k))
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => { setForm((f) => ({ ...f, [key]: value })) }
  const permission = accountPermission(owner)
  const fieldError = (name: string): string | undefined => {
    const fields = (save.error as { fields?: Record<string, string[] | string> } | null)?.fields
    const value = fields?.[name]
    return Array.isArray(value) ? value[0] : value
  }
  const bankOptions = selectableValues(banks.all, form.bank_ref ? Number(form.bank_ref) : null).map((v) => ({ value: String(v.id), label: v.name }))
  const currencyCodes = [...new Set([...selectableValues(currencies.all, null).map((v) => v.code).filter(Boolean), ...(form.currency ? [form.currency] : [])])]

  const submit = () => {
    if (!form.bank.trim() && !form.bank_ref && !form.iban.trim()) {
      setLocal(t('accounts.bankOrIban'))
      return
    }
    setLocal('')
    save.mutate(
      {
        id: account?.id ?? null,
        body: {
          ...(account ? {} : { [owner.kind]: owner.id }),
          bank: form.bank.trim(), bank_ref: form.bank_ref ? Number(form.bank_ref) : null, bic: form.bic.trim(), swift: form.swift.trim(), iban: form.iban,
          kbe: form.kbe.trim(), currency: form.currency, transit_account: form.transit_account.trim(), corr_account: form.corr_account.trim(),
          correspondent_bank: form.correspondent_bank.trim(), note: form.note.trim(),
          ...(form.is_default ? { is_default: true } : {}),
          ...(form.is_currency_default ? { is_currency_default: true } : {}),
        },
      },
      { onSuccess: onClose },
    )
  }
  return (
    <Dialog
      open
      title={account ? t('accounts.edit') : t('accounts.new')}
      onClose={onClose}
      busy={save.isPending}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>{t('common.cancel')}</Button>
          <WriteButton permission={permission} variant="primary" onClick={submit} disabled={save.isPending}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </WriteButton>
        </>
      }
    >
      <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {local ? <Banner kind="error">{local}</Banner> : null}
        {save.isError && !fieldError('iban') && !fieldError('currency') ? <Banner kind="error">{errorMessage(save.error, t)}</Banner> : null}
        {banks.allowed && bankOptions.length > 0 ? (
          <Select label={t('parties.bank')} value={form.bank_ref} placeholder={t('accounts.otherBank')} options={bankOptions} onChange={(v) => { set('bank_ref', v) }} />
        ) : null}
        {!form.bank_ref ? <TextField label={form.bank_ref || (banks.allowed && bankOptions.length > 0) ? t('accounts.bankName') : t('parties.bank')} value={form.bank} onChange={(e) => { set('bank', e.target.value) }} /> : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField label={t('parties.iban')} value={form.iban} error={fieldError('iban')} hint={t('parties.ibanHint')} onChange={(e) => { set('iban', e.target.value) }} />
          {currencyCodes.length > 0 ? (
            <Select label={t('accounts.currency')} value={form.currency} placeholder={t('common.notSelected')} options={currencyCodes.map((c) => ({ value: c, label: c }))} error={fieldError('currency')} onChange={(v) => { set('currency', v) }} />
          ) : (
            <TextField label={t('accounts.currency')} value={form.currency} maxLength={3} placeholder="KZT" error={fieldError('currency')} onChange={(e) => { set('currency', e.target.value) }} />
          )}
          {optional.isShown('transit_account') ? <TextField label={t('accounts.transit')} value={form.transit_account} onChange={(e) => { set('transit_account', e.target.value) }} /> : null}
          {optional.isShown('bic') ? <TextField label={t('accounts.bicOnly')} value={form.bic} maxLength={16} onChange={(e) => { set('bic', e.target.value) }} /> : null}
          {optional.isShown('swift') ? <TextField label={t('accounts.swift')} value={form.swift} maxLength={16} onChange={(e) => { set('swift', e.target.value) }} /> : null}
          {optional.isShown('corr_account') ? <TextField label={t('accounts.corrAccount')} value={form.corr_account} onChange={(e) => { set('corr_account', e.target.value) }} /> : null}
          {optional.isShown('correspondent_bank') ? <TextField label={t('accounts.correspondentBank')} value={form.correspondent_bank} fieldClassName="sm:col-span-2" onChange={(e) => { set('correspondent_bank', e.target.value) }} /> : null}
          {optional.isShown('kbe') ? <TextField label={t('accounts.kbe')} value={form.kbe} maxLength={4} onChange={(e) => { set('kbe', e.target.value) }} /> : null}
        </div>
        <AddChips
          items={[
            { key: 'transit_account', label: t('accounts.transit') }, { key: 'bic', label: t('accounts.bicOnly') }, { key: 'kbe', label: t('accounts.kbe') },
            { key: 'correspondent_bank', label: t('accounts.correspondentBank') }, { key: 'corr_account', label: t('accounts.corrAccount') }, { key: 'swift', label: t('accounts.swift') },
          ].filter((c) => !optional.isShown(c.key))}
          onAdd={optional.open}
        />
        <TextField label={t('accounts.note')} value={form.note} onChange={(e) => { set('note', e.target.value) }} />
        <div>
          <Checkbox label={t('accounts.currencyDefault')} checked={form.is_currency_default} disabled={account?.is_currency_default === true || !form.currency} onChange={(e) => { set('is_currency_default', e.target.checked) }} />
          <p className="ml-6 text-xs text-muted">{t('accounts.currencyDefaultHint')}</p>
        </div>
        <Checkbox label={t('accounts.makeDefault')} checked={form.is_default} disabled={account?.is_default === true} onChange={(e) => { set('is_default', e.target.checked) }} />
      </form>
    </Dialog>
  )
}

/** Банковские счета стороны или юрлица компании (единый источник реквизитов): список, добавление, правка, счёт по умолчанию. */
export function BankAccountsPanel({ owner }: { owner: AccountOwner }) {
  const { t } = useTranslation()
  const list = useAccounts(owner)
  const remove = useDeleteAccount(owner)
  const [editor, setEditor] = useState<{ account: BankAccount | null; nonce: number } | null>(null)
  const [toDelete, setToDelete] = useState<BankAccount | null>(null)
  const permission = accountPermission(owner)
  const rows = list.data ?? []

  return (
    <Card>
      <CardHeader
        title={t('accounts.title')}
        hint={t('accounts.hint')}
        actions={<WriteButton permission={permission} variant="primary" icon={Plus} onClick={() => { setEditor({ account: null, nonce: Date.now() }) }}>{t('accounts.add')}</WriteButton>}
      />
      {list.isPending ? <div className="p-4"><Spinner label={t('common.loading')} /></div> : null}
      {list.isError ? <div className="p-4"><Banner kind="error">{errorMessage(list.error, t)}</Banner></div> : null}
      {list.data && rows.length === 0 ? <EmptyState icon={Landmark} title={t('accounts.empty')} hint={t('accounts.emptyHint')} /> : null}
      {rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="stack-table w-full text-left text-sm">
            <thead className="border-b border-line text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">{t('parties.bank')}</th>
                <th className="px-4 py-2 font-medium">{t('accounts.ibanColumn')}</th>
                <th className="px-4 py-2 font-medium">{t('accounts.currencyColumn')}</th>
                <th className="px-4 py-2 font-medium">{t('accounts.bicOnly')}</th>
                <th className="px-4 py-2 font-medium">{t('accounts.swift')}</th>
                <th className="px-4 py-2 font-medium">{t('accounts.note')}</th>
                <th className="w-24 px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((a) => (
                <tr key={a.id}>
                  <td data-label={t('parties.bank')} className="px-4 py-2">
                    <span className="font-medium">{a.bank}</span>
                    {a.is_default ? <span className="ml-2"><Badge tone="success">{t('accounts.default')}</Badge></span> : null}
                    {a.correspondent_bank ? <span className="block text-xs text-muted">{t('accounts.correspondentBank')}: {a.correspondent_bank}</span> : null}
                  </td>
                  <td data-label={t('accounts.ibanColumn')} className="px-4 py-2 tabular-nums">
                    {a.iban}
                    {a.transit_account ? <span className="block text-xs text-muted">{t('accounts.transit')}: {a.transit_account}</span> : null}
                    {a.corr_account ? <span className="block text-xs text-muted">{t('accounts.corrAccount')}: {a.corr_account}</span> : null}
                  </td>
                  <td data-label={t('accounts.currencyColumn')} className="px-4 py-2">
                    {a.currency}
                    {a.is_currency_default ? <span className="ml-2"><Badge tone="info">{t('accounts.currencyMain')}</Badge></span> : null}
                  </td>
                  <td data-label={t('accounts.bicOnly')} className="px-4 py-2">{a.bic}</td>
                  <td data-label={t('accounts.swift')} className="px-4 py-2">{a.swift}</td>
                  <td data-label={t('accounts.note')} className="px-4 py-2 text-xs text-muted">{[a.kbe && `${t('accounts.kbe')}: ${a.kbe}`, a.note].filter(Boolean).join(' · ')}</td>
                  <td data-actions className="px-4 py-2">
                    <span className="flex justify-end gap-1">
                      <EditButton permission={permission} label={t('accounts.editNamed', { iban: a.iban || a.bank })} onClick={() => { setEditor({ account: a, nonce: Date.now() }) }} />
                      <DeleteButton permission={permission} label={t('accounts.deleteNamed', { iban: a.iban || a.bank })} onClick={() => { setToDelete(a) }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {editor ? <AccountDialog key={editor.nonce} owner={owner} account={editor.account} onClose={() => { setEditor(null) }} /> : null}
      <ConfirmDialog
        open={toDelete !== null}
        danger
        title={t('accounts.deleteTitle')}
        message={t('accounts.deleteMessage', { iban: toDelete?.iban || toDelete?.bank || '' })}
        confirmLabel={t('common.delete')}
        busy={remove.isPending}
        error={remove.isError ? errorMessage(remove.error, t) : undefined}
        onConfirm={() => { if (toDelete) remove.mutate(toDelete.id, { onSuccess: () => { setToDelete(null) } }) }}
        onCancel={() => { setToDelete(null); remove.reset() }}
      />
    </Card>
  )
}
