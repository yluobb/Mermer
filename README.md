# Mermer

A small, friendly podcast editor built around one workflow: two people record remotely, jot down timestamps of spots to fix while talking, and only touch those spots afterwards.

Everything runs in the browser. No uploads, no accounts.

## What it does (MVP)

1. **Two tracks, lined up automatically.** Drop in both recordings. Mermer finds the opening phrase (“hello大家好，欢迎来到啊哈”) on each and aligns them. Nudge by ±10/100 ms if needed.
2. **Edit notes that never drift.** Paste the timestamps you jotted down (`12:34 重录开头`). Each becomes a marker pinned to the original recording, and cuts are stored as “skip 12:30 to 12:41” rather than chopping the audio. So cutting one spot never moves the others. Jump between notes with ← →.
3. **Cut or mute.** Drag to select, then cut from both tracks (X) or mute one person (a cough, a notification). Short crossfades keep cuts click free. Undo with ⌘Z.
4. **Intro and outro music.** Saved once in the browser, added to every episode with fade in and fade out.
5. **Even out voices** and **export a single MP3**.

## Develop

```sh
npm install
npm run dev     # http://localhost:5173
npm test
npm run build
```

## How it works

- `src/lib/timeline.ts`: the edit model. Markers and cuts live on the original recording's clock; `TimeMap` maps between that and the finished episode. `scheduleEpisode` lays out voices and music for both live preview and export.
- `src/lib/audio.ts`: decoding (voices mono at 32 kHz to keep long episodes light), waveform peaks, opening phrase detection, voice leveling.
- `src/lib/render.ts` and `mp3.worker.ts`: offline mix with a gentle limiter, then MP3 encoding in a worker.

## Next up

Editing by transcript (Mandarin/English mixed), trimming long silences, chapter list and show notes.
