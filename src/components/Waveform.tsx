import { useEffect, useRef } from 'react'
import { markerShift, type Marker, type Mute, type ProjectState } from '../lib/types'
import { fmt } from '../lib/markers'

export const PEAKS_PER_SECOND = 100

interface Props {
  peaksA: Float32Array
  peaksB: Float32Array
  project: ProjectState
  viewStart: number
  viewLength: number
  playhead: number
  selection: { start: number; end: number } | null
  selectedCut: string | null
  activeMarker: string | null
  onSeek: (t: number) => void
  onSelect: (sel: { start: number; end: number } | null) => void
  onPickCut: (id: string | null) => void
}

const COLORS = {
  bg: '#fffaf3',
  grid: '#efe4d4',
  a: '#e0703a',
  b: '#2f8f83',
  cut: 'rgba(214, 69, 65, 0.18)',
  cutEdge: '#d64541',
  cutSelected: 'rgba(214, 69, 65, 0.35)',
  mute: 'rgba(60, 60, 60, 0.18)',
  marker: '#c9a227',
  markerActive: '#8a6d00',
  selection: 'rgba(80, 110, 220, 0.18)',
  playhead: '#222',
  text: '#5b4a3a',
}

export function Waveform(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x0: number; t0: number; moved: boolean } | null>(null)
  const { peaksA, peaksB, project, viewStart, viewLength, playhead, selection, selectedCut, activeMarker } = props

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const w = c.clientWidth
    const h = c.clientHeight
    c.width = w * dpr
    c.height = h * dpr
    const g = c.getContext('2d')!
    g.scale(dpr, dpr)
    g.fillStyle = COLORS.bg
    g.fillRect(0, 0, w, h)

    const ruler = 18
    const laneH = (h - ruler) / 2
    const xOf = (t: number) => ((t - viewStart) / viewLength) * w

    // Ruler ticks.
    const step = viewLength > 120 ? 30 : viewLength > 40 ? 10 : viewLength > 15 ? 5 : 1
    g.fillStyle = COLORS.text
    g.font = '11px system-ui, sans-serif'
    for (let t = Math.ceil(viewStart / step) * step; t < viewStart + viewLength; t += step) {
      const x = xOf(t)
      g.fillStyle = COLORS.grid
      g.fillRect(x, ruler, 1, h - ruler)
      g.fillStyle = COLORS.text
      g.fillText(fmt(t), x + 3, 12)
    }

    const lane = (peaks: Float32Array, shift: number, top: number, color: string) => {
      g.fillStyle = color
      const mid = top + laneH / 2
      for (let x = 0; x < w; x++) {
        const t0 = viewStart + (x / w) * viewLength - shift
        const t1 = viewStart + ((x + 1) / w) * viewLength - shift
        let i0 = Math.floor(t0 * PEAKS_PER_SECOND)
        let i1 = Math.max(i0 + 1, Math.floor(t1 * PEAKS_PER_SECOND))
        if (i1 <= 0 || i0 >= peaks.length) continue
        i0 = Math.max(0, i0)
        i1 = Math.min(peaks.length, i1)
        let m = 0
        for (let i = i0; i < i1; i++) if (peaks[i] > m) m = peaks[i]
        const amp = Math.min(1, Math.sqrt(m)) * (laneH / 2 - 4)
        g.fillRect(x, mid - amp, 1, Math.max(1, amp * 2))
      }
    }
    lane(peaksA, 0, ruler, COLORS.a)
    lane(peaksB, project.bStart, ruler + laneH, COLORS.b)

    g.fillStyle = COLORS.text
    g.font = '600 12px system-ui, sans-serif'
    g.fillText(project.nameA, 6, ruler + 14)
    g.fillText(project.nameB, 6, ruler + laneH + 14)

    const shade = (r: { start: number; end: number }, top: number, height: number, color: string) => {
      const x0 = xOf(r.start)
      const x1 = xOf(r.end)
      if (x1 < 0 || x0 > w) return
      g.fillStyle = color
      g.fillRect(x0, top, x1 - x0, height)
    }
    for (const m of project.mutes as Mute[]) shade(m, m.track === 'A' ? ruler : ruler + laneH, laneH, COLORS.mute)
    for (const cut of project.cuts) {
      shade(cut, ruler, h - ruler, cut.id === selectedCut ? COLORS.cutSelected : COLORS.cut)
      g.fillStyle = COLORS.cutEdge
      g.fillRect(xOf(cut.start), ruler, 2, h - ruler)
      g.fillRect(xOf(cut.end) - 2, ruler, 2, h - ruler)
    }
    if (selection) shade(selection, ruler, h - ruler, COLORS.selection)

    for (const mk of project.markers as Marker[]) {
      const x = xOf(mk.time + markerShift(project))
      if (x < -200 || x > w) continue
      const active = mk.id === activeMarker
      g.fillStyle = active ? COLORS.markerActive : COLORS.marker
      g.fillRect(x - 1, ruler, active ? 3 : 2, h - ruler)
      g.beginPath()
      g.moveTo(x - 6, ruler)
      g.lineTo(x + 6, ruler)
      g.lineTo(x, ruler + 8)
      g.fill()
      if (mk.label) {
        g.font = '12px system-ui, sans-serif'
        const tw = g.measureText(mk.label).width
        g.fillStyle = 'rgba(255,250,243,0.9)'
        g.fillRect(x + 4, ruler + 10, tw + 8, 18)
        g.fillStyle = COLORS.markerActive
        g.fillText(mk.label, x + 8, ruler + 23)
      }
    }

    const px = xOf(playhead)
    g.fillStyle = COLORS.playhead
    g.fillRect(px - 1, 0, 2, h)
  }, [peaksA, peaksB, project, viewStart, viewLength, playhead, selection, selectedCut, activeMarker])

  const timeAt = (clientX: number) => {
    const r = canvas.current!.getBoundingClientRect()
    return viewStart + ((clientX - r.left) / r.width) * viewLength
  }

  return (
    <canvas
      ref={canvas}
      className="waveform"
      onPointerDown={(e) => {
        ;(e.target as HTMLCanvasElement).setPointerCapture(e.pointerId)
        drag.current = { x0: e.clientX, t0: timeAt(e.clientX), moved: false }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        if (Math.abs(e.clientX - d.x0) > 4) d.moved = true
        if (d.moved) {
          const t = timeAt(e.clientX)
          props.onSelect({ start: Math.min(d.t0, t), end: Math.max(d.t0, t) })
        }
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        if (!d || d.moved) return
        const t = timeAt(e.clientX)
        const hit = project.cuts.find((c) => t >= c.start && t <= c.end)
        props.onPickCut(hit ? hit.id : null)
        props.onSelect(null)
        props.onSeek(t)
      }}
    />
  )
}
