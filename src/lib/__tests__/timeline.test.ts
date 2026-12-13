import { describe, expect, it } from 'vitest'
import { TimeMap, subtract } from '../timeline'
import { parseMarkerList } from '../markers'

describe('TimeMap', () => {
  it('keeps later markers pinned after an earlier cut', () => {
    const map = new TimeMap({ start: 0, end: 600 }, [{ id: 'a', start: 100, end: 130 }])
    expect(map.toEdited(50)).toBe(50)
    expect(map.toEdited(300)).toBe(270) // a note at 5:00 lands 30s earlier in the episode
    expect(map.toReference(270)).toBe(300)
    expect(map.editedLength).toBe(570)
    expect(map.isCut(110)).toBe(true)
  })
  it('merges overlapping cuts', () => {
    const map = new TimeMap({ start: 0, end: 100 }, [
      { id: 'a', start: 10, end: 20 },
      { id: 'b', start: 15, end: 30 },
      { id: 'c', start: 50, end: 60 },
    ])
    expect(map.editedLength).toBe(70)
    expect(map.toEdited(70)).toBe(40)
  })
  it('subtracts mutes from spans', () => {
    expect(subtract({ start: 0, end: 10 }, [{ start: 2, end: 3 }, { start: 8, end: 12 }])).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 8 },
    ])
  })
})

describe('parseMarkerList', () => {
  it('reads jotted notes in mixed formats', () => {
    const m = parseMarkerList('12:34 重录开头\n1:02:03 - cough\nno time here\n5：06，删掉')
    expect(m.map((x) => [x.raw, x.label])).toEqual([
      [306, '删掉'],
      [754, '重录开头'],
      [3723, 'cough'],
    ])
  })
})
