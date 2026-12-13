/** Working sample rate for voice tracks. Mono 32 kHz keeps an hour-long track around 460 MB lighter than stereo 48 kHz while staying well above speech bandwidth. */
export const VOICE_RATE = 32000
export const EXPORT_RATE = 44100

export async function decodeFile(file: Blob, sampleRate: number, mono: boolean): Promise<AudioBuffer> {
  const data = await file.arrayBuffer()
  const ctx = new OfflineAudioContext(1, 1, sampleRate)
  const buf = await ctx.decodeAudioData(data)
  if (!mono || buf.numberOfChannels === 1) return buf
  const out = new AudioBuffer({ length: buf.length, numberOfChannels: 1, sampleRate: buf.sampleRate })
  const dst = out.getChannelData(0)
  const n = buf.numberOfChannels
  for (let c = 0; c < n; c++) {
    const src = buf.getChannelData(c)
    for (let i = 0; i < src.length; i++) dst[i] += src[i] / n
  }
  return out
}

/** Max-abs peaks, `perSecond` bins per second, for drawing waveforms. */
export function computePeaks(buf: AudioBuffer, perSecond = 100): Float32Array {
  const data = buf.getChannelData(0)
  const bin = Math.max(1, Math.floor(buf.sampleRate / perSecond))
  const out = new Float32Array(Math.ceil(data.length / bin))
  for (let b = 0; b < out.length; b++) {
    let m = 0
    const end = Math.min(data.length, (b + 1) * bin)
    for (let i = b * bin; i < end; i++) {
      const v = data[i] < 0 ? -data[i] : data[i]
      if (v > m) m = v
    }
    out[b] = m
  }
  return out
}

/** RMS per 20 ms window. */
function rmsWindows(buf: AudioBuffer, maxSeconds: number, win = 0.02): Float32Array {
  const data = buf.getChannelData(0)
  const w = Math.floor(buf.sampleRate * win)
  const n = Math.min(Math.floor(data.length / w), Math.floor(maxSeconds / win))
  const out = new Float32Array(n)
  for (let k = 0; k < n; k++) {
    let s = 0
    for (let i = k * w; i < (k + 1) * w; i++) s += data[i] * data[i]
    out[k] = Math.sqrt(s / w)
  }
  return out
}

/**
 * Finds when speech first starts (the opening "hello大家好，欢迎来到啊哈").
 * Looks for the first stretch of at least 250 ms clearly above the noise floor.
 */
export function detectSpeechOnset(buf: AudioBuffer, searchSeconds = 180): number {
  const win = 0.02
  const r = rmsWindows(buf, searchSeconds, win)
  if (r.length === 0) return 0
  const sorted = Array.from(r).sort((a, b) => a - b)
  const floor = sorted[Math.floor(sorted.length * 0.1)]
  const loud = sorted[Math.floor(sorted.length * 0.95)]
  const threshold = Math.max(floor * 4, floor + (loud - floor) * 0.15, 0.003)
  const need = Math.round(0.25 / win)
  let run = 0
  for (let k = 0; k < r.length; k++) {
    if (r[k] > threshold) {
      run++
      if (run >= need) return Math.max(0, (k - run + 1) * win - 0.05)
    } else if (run > 0 && r[k] < threshold * 0.5) {
      run = 0
    }
  }
  return 0
}

/** Gain that brings the speech parts of a track to a common loudness (-20 dBFS RMS). */
export function levelingGain(buf: AudioBuffer): number {
  const r = rmsWindows(buf, Infinity, 0.05)
  const sorted = Array.from(r).sort((a, b) => a - b)
  if (sorted.length === 0) return 1
  const floor = sorted[Math.floor(sorted.length * 0.1)]
  const speech = Array.from(r).filter((v) => v > floor * 4 && v > 0.002)
  if (speech.length === 0) return 1
  const rms = Math.sqrt(speech.reduce((s, v) => s + v * v, 0) / speech.length)
  const target = Math.pow(10, -20 / 20)
  return Math.min(8, Math.max(0.125, target / rms))
}
