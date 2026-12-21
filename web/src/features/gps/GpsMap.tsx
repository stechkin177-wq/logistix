import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { TONE_COLOR, type UnitMark } from './marks'
import type { Geofence, GpsUnit, TrackPoint } from './types'

// Google Hybrid (спутник с подписями)
const TILES = 'https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'
const ATTRIBUTION = '&copy; Google'
const ALMATY: L.LatLngTuple = [43.238949, 76.889709]

interface Props {
  units: GpsUnit[]
  geofences: Geofence[]
  track: TrackPoint[]
  selectedUnit: number | null
  onSelectUnit: (id: number) => void
  /** Состояние машин (цвет значка); без него - синий у привязанных к технике, серый у остальных. */
  marks?: Record<number, UnitMark>
  /** Высота и рамка карты (по умолчанию - своя высота раздела GPS). Контекст наложения у карты свой (`isolate`):
   * слои Leaflet (z-index до 1000) не должны перекрывать меню, нижнюю панель и окна сайта. */
  className?: string
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

/** Значок машины: плашка с госномером цвета состояния (выбранная - с обводкой). */
function plateIcon(label: string, color: string, active: boolean) {
  const ring = active ? `box-shadow:0 0 0 2px #fff,0 0 0 4px ${color};` : 'box-shadow:0 1px 3px rgba(15,23,42,.35);'
  return L.divIcon({
    className: 'gps-plate',
    html: `<span style="display:inline-block;transform:translate(-50%,-50%);white-space:nowrap;padding:2px 7px;border:2px solid #fff;border-radius:7px;background:${color};color:#fff;font:600 12px/16px system-ui,sans-serif;${ring}">${escapeHtml(label)}</span>`,
    iconSize: [0, 0],
  })
}

/** Карта OpenStreetMap: техника на связи, геозоны (круги и контуры) и трек выбранного юнита. */
export default function GpsMap({ units, geofences, track, selectedUnit, onSelectUnit, marks, className }: Props) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layers = useRef<L.LayerGroup | null>(null)
  const fitted = useRef(false)
  const bounds = useRef<L.LatLngBounds | null>(null)
  const hasTrack = useRef(false)

  useEffect(() => {
    if (!box.current) return
    const instance = L.map(box.current, { center: ALMATY, zoom: 5, scrollWheelZoom: true })
    L.tileLayer(TILES, { attribution: ATTRIBUTION, subdomains: '0123', maxZoom: 20, referrerPolicy: 'origin' }).addTo(instance)
    layers.current = L.layerGroup().addTo(instance)
    map.current = instance
    // карта в ленивом блоке или в сетке получает размер позже: пересчитать и заново вписать машины
    const observer = new ResizeObserver(() => {
      instance.invalidateSize()
      const b = bounds.current
      if (b && !hasTrack.current) instance.fitBounds(b, { padding: [40, 40], maxZoom: 12 })
    })
    observer.observe(box.current)
    return () => { observer.disconnect(); instance.remove(); map.current = null; layers.current = null; fitted.current = false }
  }, [])

  useEffect(() => {
    const group = layers.current
    const instance = map.current
    if (!group || !instance) return
    group.clearLayers()
    const points: L.LatLngTuple[] = []
    for (const g of geofences) {
      if (!g.is_active) continue
      const style = { color: g.source === 'wialon' ? '#7c3aed' : '#0891b2', weight: 1.5, fillOpacity: 0.12 }
      const shape = g.shape === 'polygon' && g.polygon
        ? L.polygon(g.polygon, style)
        : L.circle([Number(g.lat), Number(g.lon)], { ...style, radius: g.radius_m })
      shape.bindTooltip(g.name).addTo(group)
    }
    for (const u of units) {
      if (!u.lat || !u.lon) continue
      const pos: L.LatLngTuple = [Number(u.lat), Number(u.lon)]
      const active = u.id === selectedUnit
      const tone = marks?.[u.id]?.tone ?? (u.vehicle !== null ? 'moving' : 'none')
      L.marker(pos, { icon: plateIcon(u.vehicle_plate ?? u.name, TONE_COLOR[tone], active), keyboard: false, riseOnHover: true, zIndexOffset: active ? 1000 : 0 })
        .bindTooltip(`${u.vehicle_plate ?? u.name}${u.speed_kmh ? `, ${String(u.speed_kmh)} ${t('gps.kmh')}` : ''}`)
        .on('click', () => { onSelectUnit(u.id) })
        .addTo(group)
      points.push(pos)
    }
    hasTrack.current = track.length > 1
    if (track.length > 1) {
      const line: L.LatLngTuple[] = track.map((p) => [p.lat, p.lon])
      L.polyline(line, { color: '#dc2626', weight: 4, opacity: 0.85 }).addTo(group)
      const first = line[0]
      const last = line[line.length - 1]
      if (first) L.circleMarker(first, { radius: 6, color: '#ffffff', weight: 2, fillColor: '#16a34a', fillOpacity: 1 }).bindTooltip(t('gps.trackStart')).addTo(group)
      if (last) L.circleMarker(last, { radius: 6, color: '#ffffff', weight: 2, fillColor: '#dc2626', fillOpacity: 1 }).bindTooltip(t('gps.trackEnd')).addTo(group)
      instance.fitBounds(L.latLngBounds(line), { padding: [30, 30] })
      fitted.current = true
    } else if (!fitted.current && points.length > 0) {
      bounds.current = L.latLngBounds(points)
      instance.invalidateSize()
      instance.fitBounds(bounds.current, { padding: [40, 40], maxZoom: 12 })
      fitted.current = true
    }
  }, [units, geofences, track, selectedUnit, onSelectUnit, marks, t])

  // выбранная машина: карта подъезжает к ней
  useEffect(() => {
    const instance = map.current
    if (!instance || selectedUnit === null || hasTrack.current) return
    const u = units.find((x) => x.id === selectedUnit)
    if (u?.lat && u.lon) instance.flyTo([Number(u.lat), Number(u.lon)], Math.max(instance.getZoom(), 13), { duration: 0.6 })
  }, [selectedUnit, units])

  return <div ref={box} role="region" aria-label={t('gps.mapLabel')} className={`isolate ${className ?? 'h-[26rem] w-full overflow-hidden rounded-card border border-line md:h-[34rem]'}`} />
}
