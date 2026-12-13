import { type Marker, uid } from './types'

const TIME_RE = /(\d{1,2})\s*[:：.]\s*(\d{1,2})(?:\s*[:：.]\s*(\d{1,2}))?/

/**
 * Parses a pasted list of notes, one per line, e.g.
 *   12:34 重录开头
 *   1:02:03 - cough
 * Returns markers on the clock of whichever recording the notes follow.
 */
export type ParsedMarker = Omit<Marker, 'time'> & { raw: number }

export function parseMarkerList(text: string): ParsedMarker[] {
  const out: ParsedMarker[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = TIME_RE.exec(line)
    if (!m) continue
    const a = Number(m[1])
    const b = Number(m[2])
    const c = m[3] !== undefined ? Number(m[3]) : undefined
    const seconds = c === undefined ? a * 60 + b : a * 3600 + b * 60 + c
    const label = line
      .slice(m.index + m[0].length)
      .replace(/^[\s\-–—:：,，.。]+/, '')
      .trim()
    out.push({ id: uid(), raw: seconds, label, done: false })
  }
  return out.sort((x, y) => x.raw - y.raw)
}

export function fmt(t: number, withTenths = false): string {
  const neg = t < 0
  t = Math.abs(t)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = withTenths ? (t % 60).toFixed(1).padStart(4, '0') : String(Math.floor(t % 60)).padStart(2, '0')
  const body = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
  return (neg ? '-' : '') + body
}
