import type { ProjectState, Region, TrackId, MusicSettings } from './types'

export interface Span {
  start: number
  end: number
}

export interface Sources {
  A: AudioBuffer
  B: AudioBuffer
  intro?: AudioBuffer | null
  outro?: AudioBuffer | null
}

/** The full span of the conversation on the reference clock (track A). */
export function referenceSpan(p: ProjectState, durA: number, durB: number): Span {
  return { start: Math.min(0, p.bStart), end: Math.max(durA, p.bStart + durB) }
}

export function mergeRegions(regions: Span[]): Span[] {
  const sorted = regions
    .filter((r) => r.end > r.start)
    .map((r) => ({ start: r.start, end: r.end }))
    .sort((a, b) => a.start - b.start)
  const out: Span[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end)
    else out.push(r)
  }
  return out
}

/** Subtracts `holes` from `span`. */
export function subtract(span: Span, holes: Span[]): Span[] {
  const out: Span[] = []
  let cur = span.start
  for (const h of mergeRegions(holes)) {
    if (h.end <= cur || h.start >= span.end) continue
    if (h.start > cur) out.push({ start: cur, end: Math.min(h.start, span.end) })
    cur = Math.max(cur, h.end)
  }
  if (cur < span.end) out.push({ start: cur, end: span.end })
  return out
}

/**
 * Maps between the original recording (reference) clock and the edited episode clock.
 * Markers and cuts live on the reference clock, so cutting one spot never moves the others.
 */
export class TimeMap {
  readonly kept: Span[]
  readonly editedLength: number
  private readonly offsets: number[]

  constructor(span: Span, cuts: Region[]) {
    this.kept = subtract(span, cuts)
    this.offsets = []
    let acc = 0
    for (const k of this.kept) {
      this.offsets.push(acc)
      acc += k.end - k.start
    }
    this.editedLength = acc
  }

  /** Reference time to edited time. A time inside a cut maps to where the cut is. */
  toEdited(ref: number): number {
    for (let i = 0; i < this.kept.length; i++) {
      const k = this.kept[i]
      if (ref < k.start) return this.offsets[i]
      if (ref <= k.end) return this.offsets[i] + (ref - k.start)
    }
    return this.editedLength
  }

  toReference(edited: number): number {
    for (let i = 0; i < this.kept.length; i++) {
      const k = this.kept[i]
      const len = k.end - k.start
      if (edited <= this.offsets[i] + len) return k.start + Math.max(0, edited - this.offsets[i])
    }
    const last = this.kept[this.kept.length - 1]
    return last ? last.end : 0
  }

  isCut(ref: number): boolean {
    return !this.kept.some((k) => ref >= k.start && ref <= k.end)
  }
}

const XFADE = 0.012 // seconds, keeps cuts click free

export interface Placement {
  /** Episode time when the conversation starts and how long it lasts. */
  speechStart: number
  speechLength: number
  introStart: number
  outroStart: number
  total: number
}

export function placement(map: TimeMap, music: MusicSettings, intro?: AudioBuffer | null, outro?: AudioBuffer | null): Placement {
  const speechStart = intro ? Math.min(music.introSpeechAt, intro.duration) : 0
  const speechLength = map.editedLength
  const speechEnd = speechStart + speechLength
  const outroStart = outro ? Math.max(speechStart, speechEnd - music.outroLead) : speechEnd
  const total = outro ? outroStart + outro.duration : speechEnd
  return { speechStart, speechLength, introStart: 0, outroStart, total }
}

/**
 * Schedules the whole episode onto `ctx` starting `from` seconds into the episode.
 * Used both for live preview (AudioContext) and export (OfflineAudioContext).
 * Returns the source nodes so preview can stop them.
 */
export function scheduleEpisode(
  ctx: BaseAudioContext,
  dest: AudioNode,
  src: Sources,
  p: ProjectState,
  music: MusicSettings,
  map: TimeMap,
  gains: Record<TrackId, number>,
  from: number,
  includeMusic = true,
): AudioScheduledSourceNode[] {
  const nodes: AudioScheduledSourceNode[] = []
  const t0 = ctx.currentTime + (ctx instanceof AudioContext ? 0.05 : 0)
  const pl = placement(map, music, includeMusic ? src.intro : null, includeMusic ? src.outro : null)

  // Schedules `buffer[offset, offset+dur)` at episode time `at`, with fades.
  const play = (buffer: AudioBuffer, at: number, offset: number, dur: number, gain: number, fadeIn: number, fadeOut: number, destNode: AudioNode = dest) => {
    if (dur <= 0) return
    let skip = 0
    if (at + dur <= from) return
    if (at < from) skip = from - at
    const when = t0 + (at + skip - from)
    const s = ctx.createBufferSource()
    s.buffer = buffer
    const g = ctx.createGain()
    const startT = t0 + (at - from)
    const endT = startT + dur
    const fi = Math.min(fadeIn, dur / 2)
    const fo = Math.min(fadeOut, dur / 2)
    const pos = when - startT
    const level = (x: number) => (x < fi ? (gain * x) / fi : x > dur - fo ? (gain * (dur - x)) / fo : gain)
    g.gain.setValueAtTime(level(pos), when)
    if (pos < fi) g.gain.linearRampToValueAtTime(gain, startT + fi)
    if (pos < dur - fo) g.gain.setValueAtTime(gain, endT - fo)
    if (fo > 0) g.gain.linearRampToValueAtTime(0, endT)
    s.connect(g).connect(destNode)
    s.start(when, offset + skip, dur - skip)
    nodes.push(s)
  }

  // Voices: kept spans on the reference clock, minus this track's mutes.
  const voiceBus = ctx.createGain()
  voiceBus.connect(dest)
  for (const track of ['A', 'B'] as TrackId[]) {
    const buf = src[track]
    const shift = track === 'A' ? 0 : p.bStart
    const mutes = p.mutes.filter((m) => m.track === track)
    for (const k of map.kept) {
      for (const piece of subtract(k, mutes)) {
        // Clip to where this track actually has audio.
        const a = Math.max(piece.start, shift)
        const b = Math.min(piece.end, shift + buf.duration)
        if (b <= a) continue
        const at = pl.speechStart + map.toEdited(a)
        play(buf, at, a - shift, b - a, gains[track], XFADE, XFADE, voiceBus)
      }
    }
  }

  if (includeMusic && src.intro) {
    const fadeStart = pl.speechStart
    const len = Math.min(src.intro.duration, fadeStart + music.introFade)
    play(src.intro, 0, 0, len, music.volume, 0.5, Math.min(music.introFade, len))
  }
  if (includeMusic && src.outro) {
    const len = src.outro.duration
    play(src.outro, pl.outroStart, 0, len, music.volume, Math.min(music.outroLead, len), Math.min(music.outroFadeOut, len))
  }
  return nodes
}
