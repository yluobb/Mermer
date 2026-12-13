import { EXPORT_RATE } from './audio'
import { scheduleEpisode, placement, type Sources, type TimeMap } from './timeline'
import type { MusicSettings, ProjectState, TrackId } from './types'

/** Renders the finished episode offline, then encodes it to MP3 in a worker. */
export async function exportMp3(
  src: Sources,
  p: ProjectState,
  music: MusicSettings,
  map: TimeMap,
  gains: Record<TrackId, number>,
  onProgress: (stage: string, fraction: number) => void,
): Promise<Blob> {
  const pl = placement(map, music, src.intro, src.outro)
  const length = Math.ceil(pl.total * EXPORT_RATE)
  const ctx = new OfflineAudioContext(2, length, EXPORT_RATE)
  // Gentle limiter so the mix never clips.
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -3
  limiter.knee.value = 0
  limiter.ratio.value = 20
  limiter.attack.value = 0.003
  limiter.release.value = 0.1
  limiter.connect(ctx.destination)
  scheduleEpisode(ctx, limiter, src, p, music, map, gains, 0)

  onProgress('Mixing', 0)
  const timer = setInterval(() => {
    // OfflineAudioContext exposes currentTime while rendering in most browsers.
    onProgress('Mixing', Math.min(1, ctx.currentTime / pl.total))
  }, 250)
  const rendered = await ctx.startRendering().finally(() => clearInterval(timer))

  const worker = new Worker(new URL('./mp3.worker.ts', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      if (e.data.progress !== undefined) onProgress('Encoding MP3', e.data.progress)
      if (e.data.done) {
        worker.terminate()
        resolve(e.data.done as Blob)
      }
    }
    worker.onerror = (e) => {
      worker.terminate()
      reject(new Error(e.message))
    }
    const left = rendered.getChannelData(0)
    const right = rendered.getChannelData(1)
    worker.postMessage({ left, right, sampleRate: EXPORT_RATE, kbps: 128 })
  })
}
