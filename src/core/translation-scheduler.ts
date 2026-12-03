import { findCueIndexAtTime } from './cue-sync';
import type { SubtitleCue } from './types';

export interface SchedulerOptions {
  batchSize?: number;
  maxBatchChars?: number;
  prefetchBatchesAhead?: number;
  translateBatch: (texts: string[]) => Promise<string[]>;
  onProgress?: (translatedCount: number, totalCount: number) => void;
  onCuesUpdated?: () => void;
  onError?: (error: Error) => void;
}

/**
 * Windowed, seek-aware translation scheduler.
 * Prioritizes translating the batch around the user's current playback timestamp
 * first, then prefetches upcoming batches, and can cleanly cancel when switching tracks/videos.
 */
export class TranslationScheduler {
  private cues: SubtitleCue[] = [];
  private readonly batchSize: number;
  private readonly maxBatchChars: number;
  private readonly prefetchBatchesAhead: number;
  private readonly translateBatch: (texts: string[]) => Promise<string[]>;
  private readonly onProgress?: (translatedCount: number, totalCount: number) => void;
  private readonly onCuesUpdated?: () => void;
  private readonly onError?: (error: Error) => void;

  private generation = 0;
  private inFlightIndices = new Set<number>();
  private priorityIndex = 0;
  private running = false;
  private backgroundMode = true;

  constructor(options: SchedulerOptions) {
    this.batchSize = options.batchSize ?? 20;
    this.maxBatchChars = options.maxBatchChars ?? 1800;
    this.prefetchBatchesAhead = options.prefetchBatchesAhead ?? 3;
    this.translateBatch = options.translateBatch;
    this.onProgress = options.onProgress;
    this.onCuesUpdated = options.onCuesUpdated;
    this.onError = options.onError;
  }

  setCues(cues: SubtitleCue[], currentTime = 0): void {
    this.generation++;
    this.cues = cues;
    this.inFlightIndices.clear();
    this.priorityIndex = findCueIndexAtTime(cues, currentTime);
    this.running = false;
    this.notifyProgress();
    void this.pump();
  }

  /**
   * Updates priority window when the user plays forward or seeks to a new timestamp.
   */
  prioritizeTime(currentTime: number): void {
    if (this.cues.length === 0) return;
    this.priorityIndex = findCueIndexAtTime(this.cues, currentTime);
    void this.pump();
  }

  setBackgroundPrefetch(enabled: boolean): void {
    this.backgroundMode = enabled;
    if (enabled) {
      void this.pump();
    }
  }

  cancel(): void {
    this.generation++;
    this.inFlightIndices.clear();
    this.running = false;
  }

  getTranslatedCount(): number {
    let count = 0;
    for (const c of this.cues) {
      if (typeof c.translated === 'string') count++;
    }
    return count;
  }

  private pickNextBatchIndices(): number[] {
    const n = this.cues.length;
    if (n === 0) return [];

    // Search forward from priorityIndex first (covering current playback + lookahead),
    // then wrap around to earlier untranslated cues if backgroundMode is enabled.
    const maxLookahead = this.backgroundMode
      ? n
      : Math.min(n, this.batchSize * (this.prefetchBatchesAhead + 1));

    let startCandidate = -1;
    for (let offset = 0; offset < maxLookahead; offset++) {
      const idx = (this.priorityIndex + offset) % n;
      if (!this.backgroundMode && this.priorityIndex + offset >= n) break;
      const cue = this.cues[idx];
      if (cue.translated === undefined && !this.inFlightIndices.has(idx)) {
        startCandidate = idx;
        break;
      }
    }

    if (startCandidate < 0) return [];

    const batch: number[] = [];
    let chars = 0;
    for (let i = startCandidate; i < n && batch.length < this.batchSize; i++) {
      const cue = this.cues[i];
      if (cue.translated !== undefined || this.inFlightIndices.has(i)) {
        continue;
      }
      const nextChars = chars + cue.original.length;
      if (batch.length > 0 && nextChars > this.maxBatchChars) {
        break;
      }
      batch.push(i);
      chars = nextChars;
    }

    return batch;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const myGen = this.generation;

    try {
      while (myGen === this.generation) {
        const indices = this.pickNextBatchIndices();
        if (indices.length === 0) break;

        for (const idx of indices) {
          this.inFlightIndices.add(idx);
        }

        const texts = indices.map((idx) => this.cues[idx].original);
        try {
          const translated = await this.translateBatch(texts);
          if (myGen !== this.generation) break;

          for (let i = 0; i < indices.length; i++) {
            const cueIdx = indices[i];
            const result = translated[i];
            if (typeof result === 'string' && result.length > 0) {
              this.cues[cueIdx].translated = result;
            } else {
              this.cues[cueIdx].translated = this.cues[cueIdx].original;
            }
          }

          this.notifyProgress();
          this.onCuesUpdated?.();
        } catch (err) {
          if (myGen !== this.generation) break;
          this.onError?.(err instanceof Error ? err : new Error(String(err)));
          // Stop tight retry loops on persistent provider failure; user seek or settings change will re-trigger.
          break;
        } finally {
          for (const idx of indices) {
            this.inFlightIndices.delete(idx);
          }
        }
      }
    } finally {
      if (myGen === this.generation) {
        this.running = false;
      }
    }
  }

  private notifyProgress(): void {
    this.onProgress?.(this.getTranslatedCount(), this.cues.length);
  }
}
