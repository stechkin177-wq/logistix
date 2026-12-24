import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../../shared/api/errors'
import { useAuth } from '../../shared/auth/useAuth'
import { loginErrorKey } from './loginError'
import { loadAttempt, saveAttempt, startAttempt, type Attempt, type Channel, type CheckResult } from './messenger'

/** Подтверждение номера мессенджером, общее для входа и регистрации: знакомый номер входит,
    про новый узнаёт страница (`onNew`), подтверждённая попытка сохраняется для анкеты. */
export function useMessengerEntry({ onNew, onLogin }: { onNew: (attempt: Attempt & { phone: string }) => void; onLogin: () => void }) {
  const { t } = useTranslation()
  const { acceptLogin } = useAuth()
  // незаконченная попытка продолжается после перезагрузки
  const [attempt, setAttempt] = useState<Attempt | null>(() => { const saved = loadAttempt(); return saved?.phone ? null : saved })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (next: Attempt | null) => { saveAttempt(next); setAttempt(next) }

  const start = async (channel: Channel) => {
    setBusy(true)
    setError(null)
    // окно открываем сразу по нажатию: после ответа сервера браузер принял бы его за рекламу
    const tab = window.open('', '_blank')
    try {
      const { secret, link } = await startAttempt(channel)
      set({ secret, link, channel })
      if (tab) {
        tab.opener = null
        tab.location.href = link
      }
    } catch (e) {
      tab?.close()
      setError(t(loginErrorKey(e)))
    } finally {
      setBusy(false)
    }
  }
  const onResult = async (result: Exclude<CheckResult, { status: 'waiting' }>) => {
    if (result.status === 'new') {
      if (!attempt) return
      const confirmed = { ...attempt, phone: result.phone }
      saveAttempt(confirmed)
      setAttempt(null)
      onNew(confirmed)
      return
    }
    set(null)
    if (result.status === undefined) {
      setBusy(true)
      try {
        await acceptLogin(result)
        onLogin()
      } catch (e) {
        if (!(e instanceof ApiError && ['subscription_blocked', 'company_pending', 'company_rejected'].includes(e.code))) setError(t(loginErrorKey(e)))
      } finally {
        setBusy(false)
      }
      return
    }
    setError(t(result.status === 'failed' ? `auth.failed.${result.reason}` : result.status === 'password' ? 'auth.passwordOnly' : 'auth.expired'))
  }
  return {
    attempt, busy, error, setError, start,
    wait: {
      onResult: (result: Exclude<CheckResult, { status: 'waiting' }>) => void onResult(result),
      onError: (e: ApiError) => { set(null); setError(t(loginErrorKey(e))) },
      onCancel: () => { set(null) },
    },
  }
}
