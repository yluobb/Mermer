export type TrackId = 'A' | 'B'

export interface Region {
  id: string
  start: number // reference time (seconds on track A's clock)
  end: number
}

export interface Mute extends Region {
  track: TrackId
}

export interface Marker {
  id: string
  time: number // on the clock of the recording the notes follow (ProjectState.markerClock)
  label: string
  done: boolean
}

export interface MusicSettings {
  introSpeechAt: number // seconds into the intro when the conversation starts
  introFade: number // seconds the intro takes to fade out once speech starts
  outroLead: number // seconds before speech ends that the outro starts fading in
  outroFadeOut: number // fade at the very end of the outro
  volume: number // 0..1
}

export interface ProjectState {
  nameA: string
  nameB: string
  /** Where track B starts on track A's clock (seconds). B time = A time - bStart. */
  bStart: number
  markerClock: TrackId
  markers: Marker[]
  cuts: Region[]
  mutes: Mute[]
  gainA: number
  gainB: number
  levelVoices: boolean
}

export const defaultMusic: MusicSettings = {
  introSpeechAt: 8,
  introFade: 3,
  outroLead: 3,
  outroFadeOut: 3,
  volume: 0.7,
}

export const emptyProject: ProjectState = {
  nameA: 'Bonnie',
  nameB: 'Friend',
  bStart: 0,
  markerClock: 'A',
  markers: [],
  cuts: [],
  mutes: [],
  gainA: 1,
  gainB: 1,
  levelVoices: true,
}

/** Shift from the notes' clock to the reference (track A) clock. */
export const markerShift = (p: ProjectState) => (p.markerClock === 'B' ? p.bStart : 0)

export const uid = () => Math.random().toString(36).slice(2, 10)
