import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Waveform } from './components/Waveform'
import { Overview } from './components/Overview'
import { computePeaks, decodeFile, detectSpeechOnset, levelingGain, EXPORT_RATE, VOICE_RATE } from './lib/audio'
import { fmt, parseMarkerList } from './lib/markers'
import { exportMp3 } from './lib/render'
import { loadMusicSettings, loadProject, musicFiles, saveMusicSettings, saveProject } from './lib/store'
import { placement, referenceSpan, scheduleEpisode, TimeMap, type Sources } from './lib/timeline'
import { markerShift as shiftOf, type MusicSettings, type ProjectState, type TrackId, uid } from './lib/types'

interface Track {
  name: string
  buffer: AudioBuffer
  peaks: Float32Array
  onset: number
  level: number
}

type Selection = { start: number; end: number } | null

export default function App() {
  const [project, setProject] = useState<ProjectState>(loadProject)
  const [music, setMusic] = useState<MusicSettings>(loadMusicSettings)
  const [tracks, setTracks] = useState<Partial<Record<TrackId, Track>>>({})
  const [loading, setLoading] = useState<Partial<Record<TrackId, boolean>>>({})
  const [intro, setIntro] = useState<{ name: string; buffer: AudioBuffer } | null>(null)
  const [outro, setOutro] = useState<{ name: string; buffer: AudioBuffer } | null>(null)
  const history = useRef<ProjectState[]>([])

  const update = useCallback((fn: (p: ProjectState) => ProjectState) => {
    setProject((p) => {
      history.current.push(p)
      if (history.current.length > 200) history.current.shift()
      return fn(p)
    })
  }, [])
  const undo = useCallback(() => {
    const prev = history.current.pop()
    if (prev) setProject(prev)
  }, [])

  useEffect(() => saveProject(project), [project])
  useEffect(() => saveMusicSettings(music), [music])

  // Show music is remembered between episodes.
  useEffect(() => {
    ;(async () => {
      for (const slot of ['intro', 'outro'] as const) {
        const f = await musicFiles.get(slot)
        if (!f) continue
        const buffer = await decodeFile(f, EXPORT_RATE, false)
        ;(slot === 'intro' ? setIntro : setOutro)({ name: f.name, buffer })
      }
    })()
  }, [])

  const A = tracks.A
  const B = tracks.B

  const loadTrack = async (id: TrackId, file: File) => {
    setLoading((l) => ({ ...l, [id]: true }))
    try {
      const buffer = await decodeFile(file, VOICE_RATE, true)
      const t: Track = { name: file.name, buffer, peaks: computePeaks(buffer), onset: detectSpeechOnset(buffer), level: levelingGain(buffer) }
      const other = tracks[id === 'A' ? 'B' : 'A']
      setTracks((prev) => ({ ...prev, [id]: t }))
      if (other) {
        // Line both tracks up on the opening phrase.
        const a = id === 'A' ? t : other
        const b = id === 'B' ? t : other
        setProject((p) => ({ ...p, bStart: a.onset - b.onset }))
      }
    } catch (e) {
      alertError(`Couldn't read ${file.name}. Try exporting it as MP3, WAV or M4A.`, e)
    } finally {
      setLoading((l) => ({ ...l, [id]: false }))
    }
  }

  const span = useMemo(() => (A && B ? referenceSpan(project, A.buffer.duration, B.buffer.duration) : { start: 0, end: 1 }), [project, A, B])
  const map = useMemo(() => new TimeMap(span, project.cuts), [span, project.cuts])
  const gains = useMemo<Record<TrackId, number>>(
    () => ({
      A: project.gainA * (project.levelVoices && A ? A.level : 1),
      B: project.gainB * (project.levelVoices && B ? B.level : 1),
    }),
    [project.gainA, project.gainB, project.levelVoices, A, B],
  )
  const sources = useMemo<Sources | null>(
    () => (A && B ? { A: A.buffer, B: B.buffer, intro: intro?.buffer, outro: outro?.buffer } : null),
    [A, B, intro, outro],
  )

  // ---- Editor view ----
  const [viewStart, setViewStart] = useState(0)
  const [viewLength, setViewLength] = useState(40)
  const [playhead, setPlayhead] = useState(0)
  const [selection, setSelection] = useState<Selection>(null)
  const [selectedCut, setSelectedCut] = useState<string | null>(null)
  const [activeMarker, setActiveMarker] = useState<string | null>(null)

  // ---- Playback ----
  const ctxRef = useRef<AudioContext | null>(null)
  const playing = useRef<{ nodes: AudioScheduledSourceNode[]; raf: number } | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)

  const stop = useCallback(() => {
    const p = playing.current
    if (!p) return
    p.nodes.forEach((n) => {
      try {
        n.stop()
      } catch {
        /* already stopped */
      }
    })
    cancelAnimationFrame(p.raf)
    playing.current = null
    setIsPlaying(false)
  }, [])

  /** Plays the edited episode from an episode time. `speechOnly` previews without music. */
  const playEpisode = useCallback(
    (from: number, opts: { speechOnly?: boolean; seconds?: number; followRef?: boolean } = {}) => {
      if (!sources) return
      stop()
      const ctx = (ctxRef.current ??= new AudioContext())
      void ctx.resume()
      const pl = placement(map, music, opts.speechOnly ? null : sources.intro, opts.speechOnly ? null : sources.outro)
      const t0 = ctx.currentTime + 0.05
      const nodes = scheduleEpisode(ctx, ctx.destination, sources, project, music, map, gains, from, !opts.speechOnly)
      const tick = () => {
        const cur = playing.current
        if (!cur) return
        const episodeT = from + (ctx.currentTime - t0)
        if (opts.seconds && episodeT - from >= opts.seconds) return stop()
        if (episodeT >= pl.total) return stop()
        if (opts.followRef) setPlayhead(map.toReference(Math.max(0, episodeT - pl.speechStart)))
        cur.raf = requestAnimationFrame(tick)
      }
      playing.current = { nodes, raf: requestAnimationFrame(tick) }
      setIsPlaying(true)
    },
    [sources, stop, map, music, project, gains],
  )

  const playFromRef = useCallback((ref: number) => playEpisode(map.toEdited(ref), { speechOnly: true, followRef: true }), [map, playEpisode])

  // Keep the zoomed view following the playhead.
  useEffect(() => {
    if (!isPlaying) return
    if (playhead > viewStart + viewLength * 0.9 || playhead < viewStart) setViewStart(playhead - viewLength * 0.1)
  }, [playhead, isPlaying, viewStart, viewLength])

  useEffect(() => stop, [stop])

  const sortedMarkers = useMemo(() => [...project.markers].sort((a, b) => a.time - b.time), [project.markers])
  const markerShift = shiftOf(project)

  const focusMarker = useCallback(
    (id: string) => {
      const m = project.markers.find((x) => x.id === id)
      if (!m) return
      stop()
      setActiveMarker(id)
      setSelection(null)
      setViewStart(m.time + markerShift - viewLength / 3)
      setPlayhead(m.time + markerShift)
    },
    [project.markers, stop, viewLength, markerShift],
  )

  const stepMarker = useCallback(
    (dir: 1 | -1) => {
      if (sortedMarkers.length === 0) return
      const idx = sortedMarkers.findIndex((m) => m.id === activeMarker)
      const next = idx === -1 ? (dir === 1 ? 0 : sortedMarkers.length - 1) : idx + dir
      if (next >= 0 && next < sortedMarkers.length) focusMarker(sortedMarkers[next].id)
    },
    [sortedMarkers, activeMarker, focusMarker],
  )

  const cutSelection = useCallback(() => {
    if (!selection || selection.end - selection.start < 0.02) return
    stop()
    update((p) => ({ ...p, cuts: [...p.cuts, { id: uid(), ...selection }] }))
    setPlayhead(selection.start)
    setSelection(null)
  }, [selection, update, stop])

  const muteSelection = useCallback(
    (track: TrackId) => {
      if (!selection || selection.end - selection.start < 0.02) return
      stop()
      update((p) => ({ ...p, mutes: [...p.mutes, { id: uid(), track, ...selection }] }))
      setSelection(null)
    },
    [selection, update, stop],
  )

  const removeSelectedCut = useCallback(() => {
    if (!selectedCut) return
    stop()
    update((p) => ({ ...p, cuts: p.cuts.filter((c) => c.id !== selectedCut) }))
    setSelectedCut(null)
  }, [selectedCut, update, stop])

  const toggleDone = useCallback((id: string) => update((p) => ({ ...p, markers: p.markers.map((m) => (m.id === id ? { ...m, done: !m.done } : m)) })), [update])

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (!sources) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undo()
      } else if (e.key === ' ') {
        e.preventDefault()
        if (isPlaying) stop()
        else playFromRef(selection ? selection.start : playhead)
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'n') stepMarker(1)
      else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'p') stepMarker(-1)
      else if (e.key.toLowerCase() === 'x') cutSelection()
      else if (e.key.toLowerCase() === 'd' && activeMarker) toggleDone(activeMarker)
      else if (e.key === 'Backspace' || e.key === 'Delete') removeSelectedCut()
      else if (e.key === 'Escape') {
        setSelection(null)
        setSelectedCut(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sources, undo, isPlaying, stop, playFromRef, selection, playhead, stepMarker, cutSelection, removeSelectedCut, activeMarker, toggleDone])

  // ---- Markers ----
  const [markerText, setMarkerText] = useState('')
  const addMarkers = () => {
    const parsed = parseMarkerList(markerText)
    if (parsed.length === 0) return
    update((p) => ({ ...p, markers: [...p.markers, ...parsed.map(({ raw, ...m }) => ({ ...m, time: raw }))] }))
    setMarkerText('')
  }

  // ---- Export ----
  const [exporting, setExporting] = useState<{ stage: string; fraction: number } | null>(null)
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null)
  const doExport = async () => {
    if (!sources) return
    stop()
    setDownload(null)
    try {
      const blob = await exportMp3(sources, project, music, map, gains, (stage, fraction) => setExporting({ stage, fraction }))
      const date = new Date().toISOString().slice(0, 10)
      setDownload({ url: URL.createObjectURL(blob), name: `啊哈-${date}.mp3` })
    } catch (e) {
      alertError('Export failed.', e)
    } finally {
      setExporting(null)
    }
  }

  const pl = placement(map, music, intro?.buffer, outro?.buffer)
  const doneCount = project.markers.filter((m) => m.done).length
  const removed = span.end - span.start - map.editedLength

  const newEpisode = () => {
    if (!confirm('Start a new episode? This clears markers and cuts (your music stays).')) return
    stop()
    history.current = []
    setProject((p) => ({ ...p, markers: [], cuts: [], mutes: [], bStart: 0 }))
    setTracks({})
    setDownload(null)
  }

  return (
    <div className="app">
      <header>
        <h1>
          Mermer <span className="show">啊哈</span>
        </h1>
        <button className="ghost" onClick={newEpisode}>
          New episode
        </button>
      </header>

      <section className="card">
        <h2>
          <span className="num">1</span> Recordings
        </h2>
        <div className="tracks">
          {(['A', 'B'] as TrackId[]).map((id) => {
            const t = tracks[id]
            return (
              <div key={id} className={`track track-${id}`}>
                <input
                  className="track-name"
                  value={id === 'A' ? project.nameA : project.nameB}
                  onChange={(e) => setProject((p) => ({ ...p, [id === 'A' ? 'nameA' : 'nameB']: e.target.value }))}
                />
                <FileDrop label={loading[id] ? 'Reading audio…' : t ? t.name : 'Drop recording here or click to choose'} onFile={(f) => loadTrack(id, f)} />
                {t && (
                  <div className="meta">
                    {fmt(t.buffer.duration)} long · opening phrase at {fmt(t.onset, true)}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {project.markers.length > 0 && !(A && B) && (
          <p className="hint">Your notes and cuts from last time are kept. Load the same two recordings to pick up where you left off.</p>
        )}
      </section>

      {A && B && (
        <>
          <section className="card">
            <h2>
              <span className="num">2</span> Line them up
            </h2>
            <p className="hint">
              Mermer found “hello大家好，欢迎来到啊哈” on both tracks and lined them up. Have a listen, and nudge if it sounds echoey or off.
            </p>
            <div className="row">
              <button onClick={() => (isPlaying ? stop() : playFromRef(Math.max(span.start, A.onset - 0.5)))}>{isPlaying ? '■ Stop' : '▶ Listen to the opening'}</button>
              <span className="nudge">
                {project.nameB} offset <b>{(project.bStart >= 0 ? '+' : '') + project.bStart.toFixed(2)}s</b>
                {[-0.1, -0.01, 0.01, 0.1].map((d) => (
                  <button key={d} className="small" onClick={() => update((p) => ({ ...p, bStart: p.bStart + d }))}>
                    {d > 0 ? '+' : ''}
                    {Math.round(d * 1000)}ms
                  </button>
                ))}
                <button className="small ghost" onClick={() => update((p) => ({ ...p, bStart: A.onset - B.onset }))}>
                  Auto
                </button>
              </span>
            </div>
          </section>

          <section className="card">
            <h2>
              <span className="num">3</span> Your edit notes
            </h2>
            <div className="markers-input">
              <textarea
                value={markerText}
                onChange={(e) => setMarkerText(e.target.value)}
                placeholder={'Paste the timestamps you jotted down, one per line:\n12:34 重录开头\n25:10 咳嗽\n1:02:03 删掉这段'}
                rows={4}
              />
              <div className="col">
                <label>
                  Times follow
                  <select value={project.markerClock} onChange={(e) => setProject((p) => ({ ...p, markerClock: e.target.value as TrackId }))}>
                    <option value="A">{project.nameA}'s recording</option>
                    <option value="B">{project.nameB}'s recording</option>
                  </select>
                </label>
                <button onClick={addMarkers} disabled={!markerText.trim()}>
                  Add notes
                </button>
              </div>
            </div>
            {sortedMarkers.length > 0 && (
              <ul className="marker-list">
                {sortedMarkers.map((m, i) => (
                  <li key={m.id} className={`${m.id === activeMarker ? 'active' : ''} ${m.done ? 'done' : ''}`}>
                    <input type="checkbox" checked={m.done} onChange={() => toggleDone(m.id)} title="Mark as done" />
                    <button className="link" onClick={() => focusMarker(m.id)}>
                      <span className="mnum">{i + 1}</span>
                      <span className="mtime">{fmt(m.time)}</span>
                      <span className="mlabel">{m.label || 'Untitled'}</span>
                    </button>
                    <span className="medited" title="Where this lands in the finished episode">
                      episode {fmt(pl.speechStart + map.toEdited(m.time + markerShift))}
                    </span>
                    <button className="small ghost" onClick={() => update((p) => ({ ...p, markers: p.markers.filter((x) => x.id !== m.id) }))} title="Remove note">
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card editor">
            <h2>
              <span className="num">4</span> Edit
              <span className="progress-note">
                {project.markers.length > 0 && `${doneCount} of ${project.markers.length} notes done · `}
                {project.cuts.length} cuts, {fmt(removed)} removed
              </span>
            </h2>
            <Overview
              peaksA={A.peaks}
              peaksB={B.peaks}
              project={project}
              span={span}
              viewStart={viewStart}
              viewLength={viewLength}
              playhead={playhead}
              onJump={(t) => {
                setViewStart(t - viewLength / 2)
                setPlayhead(t)
              }}
            />
            <Waveform
              peaksA={A.peaks}
              peaksB={B.peaks}
              project={project}
              viewStart={viewStart}
              viewLength={viewLength}
              playhead={playhead}
              selection={selection}
              selectedCut={selectedCut}
              activeMarker={activeMarker}
              onSeek={(t) => {
                setPlayhead(t)
                if (isPlaying) playFromRef(t)
              }}
              onSelect={(s) => {
                setSelection(s)
                setSelectedCut(null)
              }}
              onPickCut={setSelectedCut}
            />
            <div className="toolbar">
              <button onClick={() => stepMarker(-1)} title="Previous note (←)">
                ◀ Prev note
              </button>
              <button className="primary" onClick={() => (isPlaying ? stop() : playFromRef(selection ? selection.start : playhead))} title="Play / pause (Space)">
                {isPlaying ? '■ Pause' : '▶ Play'}
              </button>
              <button onClick={() => stepMarker(1)} title="Next note (→)">
                Next note ▶
              </button>
              <span className="sep" />
              <button className="danger" disabled={!selection} onClick={cutSelection} title="Cut from both tracks (X)">
                ✂ Cut
              </button>
              <button disabled={!selection} onClick={() => muteSelection('A')}>
                Mute {project.nameA}
              </button>
              <button disabled={!selection} onClick={() => muteSelection('B')}>
                Mute {project.nameB}
              </button>
              <button disabled={!selectedCut} onClick={removeSelectedCut} title="Restore the selected cut (Delete)">
                Restore cut
              </button>
              <button onClick={undo} title="Undo (Ctrl/⌘ Z)">
                ↶ Undo
              </button>
              {activeMarker && (
                <button className="ghost" onClick={() => toggleDone(activeMarker)} title="Mark this note done (D)">
                  ✓ Note done
                </button>
              )}
              <span className="sep" />
              <label className="zoom">
                Zoom
                <select value={viewLength} onChange={(e) => setViewLength(Number(e.target.value))}>
                  {[10, 20, 40, 90, 180].map((s) => (
                    <option key={s} value={s}>
                      {s}s
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="hint">
              Drag across the waveform to select, then ✂ Cut. Click a red cut to select it. Keys: Space play, ← → notes, X cut, D done, ⌘Z undo. Playhead: {fmt(playhead - markerShift, true)} in the
              recording, {fmt(pl.speechStart + map.toEdited(playhead), true)} in the episode.
            </p>
          </section>

          <section className="card">
            <h2>
              <span className="num">5</span> Music & export
            </h2>
            <div className="music">
              {(['intro', 'outro'] as const).map((slot) => {
                const cur = slot === 'intro' ? intro : outro
                const set = slot === 'intro' ? setIntro : setOutro
                return (
                  <div key={slot} className="music-slot">
                    <b>{slot === 'intro' ? 'Intro' : 'Outro'} music</b>
                    <FileDrop
                      label={cur ? cur.name : 'Choose music (saved for every episode)'}
                      onFile={async (f) => {
                        try {
                          const buffer = await decodeFile(f, EXPORT_RATE, false)
                          await musicFiles.set(slot, f)
                          set({ name: f.name, buffer })
                        } catch (e) {
                          alertError(`Couldn't read ${f.name}.`, e)
                        }
                      }}
                    />
                    {cur && (
                      <button
                        className="small ghost"
                        onClick={async () => {
                          await musicFiles.remove(slot)
                          set(null)
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="sliders">
              <Slider label="Talking starts this far into the intro (s)" min={0} max={30} step={0.5} value={music.introSpeechAt} onChange={(v) => setMusic({ ...music, introSpeechAt: v })} />
              <Slider label="Intro fades out over (s)" min={0.5} max={10} step={0.5} value={music.introFade} onChange={(v) => setMusic({ ...music, introFade: v })} />
              <Slider label="Outro fades in over the last (s)" min={0} max={15} step={0.5} value={music.outroLead} onChange={(v) => setMusic({ ...music, outroLead: v })} />
              <Slider label="Outro final fade (s)" min={0} max={10} step={0.5} value={music.outroFadeOut} onChange={(v) => setMusic({ ...music, outroFadeOut: v })} />
              <Slider label="Music volume" min={0} max={1} step={0.05} value={music.volume} onChange={(v) => setMusic({ ...music, volume: v })} />
            </div>
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={project.levelVoices} onChange={(e) => setProject((p) => ({ ...p, levelVoices: e.target.checked }))} />
                Even out our voices
              </label>
              <button disabled={!intro} onClick={() => playEpisode(0, { seconds: pl.speechStart + 10 })}>
                ▶ Preview start
              </button>
              <button disabled={!outro} onClick={() => playEpisode(Math.max(0, pl.outroStart - 10))}>
                ▶ Preview ending
              </button>
              {isPlaying && <button onClick={stop}>■ Stop</button>}
            </div>
            <div className="row export">
              <button className="primary big" onClick={doExport} disabled={!!exporting}>
                {exporting ? `${exporting.stage}… ${Math.round(exporting.fraction * 100)}%` : `Export MP3 (${fmt(pl.total)})`}
              </button>
              {download && (
                <a className="download" href={download.url} download={download.name}>
                  ⬇ Download {download.name}
                </a>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  )
}

function FileDrop({ label, onFile }: { label: string; onFile: (f: File) => void }) {
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div
      className={`drop ${over ? 'over' : ''}`}
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const f = e.dataTransfer.files[0]
        if (f) onFile(f)
      }}
    >
      {label}
      <input
        ref={input}
        type="file"
        accept="audio/*,video/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onFile(f)
          e.target.value = ''
        }}
      />
    </div>
  )
}

function Slider({ label, min, max, step, value, onChange }: { label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="slider">
      <span>
        {label} <b>{value}</b>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

function alertError(msg: string, e: unknown) {
  console.error(e)
  alert(msg)
}
