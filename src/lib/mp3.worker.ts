import { Mp3Encoder } from '@breezystack/lamejs'

self.onmessage = (e: MessageEvent<{ left: Float32Array; right: Float32Array; sampleRate: number; kbps: number }>) => {
  const { left, right, sampleRate, kbps } = e.data
  const enc = new Mp3Encoder(2, sampleRate, kbps)
  const block = 1152 * 20
  const chunks: Uint8Array[] = []
  const l = new Int16Array(block)
  const r = new Int16Array(block)
  const toInt = (v: number) => (v < -1 ? -32768 : v > 1 ? 32767 : v < 0 ? v * 32768 : v * 32767)
  for (let i = 0; i < left.length; i += block) {
    const n = Math.min(block, left.length - i)
    for (let j = 0; j < n; j++) {
      l[j] = toInt(left[i + j])
      r[j] = toInt(right[i + j])
    }
    const out = enc.encodeBuffer(l.subarray(0, n), r.subarray(0, n))
    if (out.length) chunks.push(new Uint8Array(out))
    if ((i / block) % 50 === 0) self.postMessage({ progress: i / left.length })
  }
  const end = enc.flush()
  if (end.length) chunks.push(new Uint8Array(end))
  self.postMessage({ done: new Blob(chunks as BlobPart[], { type: 'audio/mpeg' }) })
}
