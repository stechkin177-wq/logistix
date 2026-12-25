import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../../shared/ui/IconButton'
import { ZoomIn, ZoomOut } from '../../shared/ui/icons'
import { pageOf } from './pageSize'

const MM_PX = 96 / 25.4

/** Содержимое документа листом: вписано по ширине окна, целиком по высоте; лупа показывает в натуральную величину. */
export function DocumentPages({ title, html }: { title: string; html: string }) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const page = pageOf(html)
  const pageW = Math.round(page.width * MM_PX)
  const pageH = Math.round(page.height * MM_PX)
  const [width, setWidth] = useState(0)
  const [height, setHeight] = useState(pageH)
  const [full, setFull] = useState(false)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(() => { setWidth(el.clientWidth) })
    ro.observe(el)
    return () => { ro.disconnect() }
  }, [])
  const fit = width > 0 ? Math.min(1, width / pageW) : 1
  const scale = full ? 1 : fit
  return (
    <div>
      {fit < 0.95 ? (
        <div className="mb-1 flex justify-end"><IconButton
          icon={full ? ZoomOut : ZoomIn}
          label={full ? t('documents.view.zoomOut') : t('documents.view.zoomIn')}
          onClick={() => { setFull(!full) }}
        /></div>
      ) : null}
      <div ref={box} className="overflow-x-auto overflow-y-hidden rounded-control border border-line bg-white">
        <div className="overflow-hidden" style={{ width: pageW * scale, height: height * scale }}>
          <iframe
            title={title}
            sandbox="allow-same-origin"
            srcDoc={html}
            onLoad={(event) => {
              const doc = event.currentTarget.contentDocument
              if (!doc?.body) return
              doc.documentElement.style.background = '#fff'
              doc.body.style.margin = '0'
              doc.body.style.boxShadow = 'none'
              setHeight(Math.max(pageH, doc.body.scrollHeight))
            }}
            style={{ width: pageW, height, transform: `scale(${String(scale)})`, transformOrigin: 'top left', border: 0 }}
          />
        </div>
      </div>
    </div>
  )
}
