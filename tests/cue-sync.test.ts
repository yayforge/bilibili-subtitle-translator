import { describe, expect, it } from 'vitest';
import { findActiveCues, findCueIndexAtTime } from '../src/core/cue-sync';
import type { SubtitleCue } from '../src/core/types';

describe('Subtitle Cue Synchronization', () => {
  const cues: SubtitleCue[] = [
    { id: 0, start: 1.0, end: 3.0, original: 'First' },
    { id: 1, start: 2.5, end: 4.5, original: 'Overlapping' },
    { id: 2, start: 6.0, end: 8.0, original: 'Third' },
    { id: 3, start: 10.0, end: 12.0, original: 'Fourth' },
  ];

  it('returns empty before first cue and between gaps', () => {
    expect(findActiveCues(cues, 0.5)).toEqual([]);
    expect(findActiveCues(cues, 5.0)).toEqual([]);
    expect(findActiveCues(cues, 12.0)).toEqual([]); // end is exclusive
  });

  it('finds single and overlapping active cues accurately', () => {
    expect(findActiveCues(cues, 1.0).map((c) => c.id)).toEqual([0]);
    expect(findActiveCues(cues, 2.75).map((c) => c.id)).toEqual([0, 1]);
    expect(findActiveCues(cues, 3.5).map((c) => c.id)).toEqual([1]);
    expect(findActiveCues(cues, 10.5).map((c) => c.id)).toEqual([3]);
  });

  it('finds next upcoming cue index at timestamp', () => {
    expect(findCueIndexAtTime(cues, 0)).toBe(0);
    expect(findCueIndexAtTime(cues, 4.6)).toBe(2);
    expect(findCueIndexAtTime(cues, 99)).toBe(3);
  });
});
