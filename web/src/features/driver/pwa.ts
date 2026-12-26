import { useEffect } from 'react'

const SHELL = 'driver-shell-v1' // как в driver-sw.js

/**
 * Service worker на весь раздел водителя, включая сам адрес /driver. Страница открылась раньше, чем он
 * встал, поэтому её файлы кладём в кэш сами: первое же открытие без связи уже работает.
 */
async function install(): Promise<void> {
  const old = (await navigator.serviceWorker.getRegistrations()).filter((r) => r.scope.endsWith('/driver/'))
  await Promise.all(old.map((r) => r.unregister()))
  await navigator.serviceWorker.register('/driver-sw.js', { scope: '/driver' })
  if (!navigator.onLine) return
  const cache = await caches.open(SHELL)
  const files = performance.getEntriesByType('resource').map((r) => new URL(r.name)).filter((u) => u.origin === location.origin && u.pathname.startsWith('/assets/')).map((u) => u.pathname)
  await Promise.all(['/driver', ...new Set(files)].map((url) => cache.add(url).catch(() => undefined)))
}

/** Подключает манифест и service worker только в области /driver (на офисных страницах их нет). */
export function useDriverPwa(): void {
  useEffect(() => {
    const link = document.createElement('link')
    link.rel = 'manifest'
    link.href = '/driver.webmanifest'
    document.head.appendChild(link)
    if ('serviceWorker' in navigator) {
      void install().catch(() => undefined)
    }
    return () => { link.remove() }
  }, [])
}
