import { useEffect, useRef } from 'react'
import { markerShift, type ProjectState } from '../lib/types'
import { PEAKS_PER_SECOND } from './Waveform'

interface Props {
  peaksA: Float32Array
  peaksB: Float32Array
  project: ProjectState
  span: { start: number; end: number }
  viewStart: number
  viewLength: number
  playhead: number
  onJump: (t: number) => void
}

/** The whole conversation at a glance: markers, cuts and the zoomed window. */
export function Overview({ peaksA, peaksB, project, span, viewStart, viewLength, playhead, onJump }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)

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
    g.fillStyle = '#f6ecdd'
    g.fillRect(0, 0, w, h)
    const len = span.end - span.start
    const xOf = (t: number) => ((t - span.start) / len) * w
    g.fillStyle = '#c9b49a'
    for (let x = 0; x < w; x++) {
      const t0 = span.start + (x / w) * len
      const t1 = span.start + ((x + 1) / w) * len
      let m = 0
      for (const [peaks, shift] of [
        [peaksA, 0],
        [peaksB, project.bStart],
      ] as const) {
        const i0 = Math.max(0, Math.floor((t0 - shift) * PEAKS_PER_SECOND))
        const i1 = Math.min(peaks.length, Math.floor((t1 - shift) * PEAKS_PER_SECOND))
        for (let i = i0; i < i1; i += 4) if (peaks[i] > m) m = peaks[i]
      }
      const amp = Math.sqrt(m) * (h / 2 - 2)
      g.fillRect(x, h / 2 - amp, 1, amp * 2)
    }
    g.fillStyle = 'rgba(214, 69, 65, 0.45)'
    for (const cut of project.cuts) g.fillRect(xOf(cut.start), 0, Math.max(2, xOf(cut.end) - xOf(cut.start)), h)
    for (const mk of project.markers) {
      g.fillStyle = mk.done ? '#9bb07a' : '#c9a227'
      g.fillRect(xOf(mk.time + markerShift(project)) - 1, 0, 3, h)
    }
    g.strokeStyle = '#5b4a3a'
    g.lineWidth = 1.5
    g.strokeRect(xOf(viewStart), 1, Math.max(4, (viewLength / len) * w), h - 2)
    g.fillStyle = '#222'
    g.fillRect(xOf(playhead) - 1, 0, 2, h)
  }, [peaksA, peaksB, project, span, viewStart, viewLength, playhead])

  return (
    <canvas
      ref={canvas}
      className="overview"
      onPointerDown={(e) => {
        const r = canvas.current!.getBoundingClientRect()
        onJump(span.start + ((e.clientX - r.left) / r.width) * (span.end - span.start))
      }}
    />
  )
}
