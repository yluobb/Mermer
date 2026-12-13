import { get, set, del } from 'idb-keyval'
import { defaultMusic, emptyProject, type MusicSettings, type ProjectState } from './types'

const PROJECT_KEY = 'mermer.project'
const MUSIC_KEY = 'mermer.music'

export function loadProject(): ProjectState {
  try {
    const raw = localStorage.getItem(PROJECT_KEY)
    if (raw) return { ...emptyProject, ...JSON.parse(raw) }
  } catch {
    /* ignore corrupt state */
  }
  return emptyProject
}

export function saveProject(p: ProjectState) {
  localStorage.setItem(PROJECT_KEY, JSON.stringify(p))
}

export function loadMusicSettings(): MusicSettings {
  try {
    const raw = localStorage.getItem(MUSIC_KEY)
    if (raw) return { ...defaultMusic, ...JSON.parse(raw) }
  } catch {
    /* ignore */
  }
  return defaultMusic
}

export function saveMusicSettings(m: MusicSettings) {
  localStorage.setItem(MUSIC_KEY, JSON.stringify(m))
}

/** Show music is kept in the browser (IndexedDB) so it is ready for every episode. */
export const musicFiles = {
  get: (slot: 'intro' | 'outro') => get<File>(`mermer.music.${slot}`),
  set: (slot: 'intro' | 'outro', f: File) => set(`mermer.music.${slot}`, f),
  remove: (slot: 'intro' | 'outro') => del(`mermer.music.${slot}`),
}
