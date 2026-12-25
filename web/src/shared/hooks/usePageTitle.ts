import { useEffect } from 'react'
import { useBranding } from '../branding/useBranding'

/** Заголовок вкладки браузера: вкладки и история различимы. null - не менять. */
export function usePageTitle(text: string | null) {
  const { app_name: appName } = useBranding()
  useEffect(() => {
    if (text === null) return
    document.title = `${text} · ${appName}`
    return () => { document.title = appName }
  }, [text, appName])
}
