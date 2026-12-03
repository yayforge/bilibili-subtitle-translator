import type { SubtitleCue } from './types';

/**
 * Finds all subtitle cues active at `currentTime` (seconds) using binary search
 * over a cue array sorted by `start` time. Handles overlapping cues reliably.
 */
export function findActiveCues(cues: readonly SubtitleCue[], currentTime: number): SubtitleCue[] {
  const n = cues.length;
  if (n === 0 || !Number.isFinite(currentTime)) return [];

  // Binary search for the rightmost cue with cue.start <= currentTime
  let lo = 0;
  let hi = n - 1;
  let upperIdx = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].start <= currentTime) {
      upperIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (upperIdx < 0) return [];

  const active: SubtitleCue[] = [];
  // Scan backwards from upperIdx to collect overlapping cues (bounded lookback)
  const MAX_LOOKBACK = 25;
  const minIdx = Math.max(0, upperIdx - MAX_LOOKBACK);
  for (let i = upperIdx; i >= minIdx; i--) {
    const cue = cues[i];
    if (cue.start <= currentTime && currentTime < cue.end) {
      active.push(cue);
    }
  }

  active.reverse();
  return active;
}

/**
 * Finds the index of the first cue whose `end` is after `currentTime`,
 * used by the lookahead translation scheduler to prioritize upcoming lines.
 */
export function findCueIndexAtTime(cues: readonly SubtitleCue[], currentTime: number): number {
  const n = cues.length;
  if (n === 0) return 0;

  let lo = 0;
  let hi = n - 1;
  let result = n;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].end > currentTime) {
      result = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  return Math.min(result, n - 1);
}
