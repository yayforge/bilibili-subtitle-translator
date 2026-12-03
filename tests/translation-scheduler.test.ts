import { describe, expect, it } from 'vitest';
import { TranslationScheduler } from '../src/core/translation-scheduler';
import type { SubtitleCue } from '../src/core/types';

function makeCues(count: number): SubtitleCue[] {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    start: i * 2,
    end: i * 2 + 1.8,
    original: `line-${i}`,
  }));
}

describe('TranslationScheduler', () => {
  it('prioritizes cues around the user seek position first', async () => {
    const cues = makeCues(10);
    const batchesSeen: string[][] = [];

    const scheduler = new TranslationScheduler({
      batchSize: 3,
      translateBatch: async (texts) => {
        batchesSeen.push(texts);
        return texts.map((t) => `TR:${t}`);
      },
    });

    // Start at t=10s (cue index 5)
    scheduler.setCues(cues, 10);
    await new Promise((r) => setTimeout(r, 40));

    expect(batchesSeen[0]).toEqual(['line-5', 'line-6', 'line-7']);
    expect(cues.every((c) => c.translated === `TR:${c.original}`)).toBe(true);
    expect(scheduler.getTranslatedCount()).toBe(10);
  });

  it('cancels stale translation batches cleanly when switching tracks', async () => {
    const firstCues = makeCues(4);
    const secondCues = makeCues(2);

    let resolveFirst!: (val: string[]) => void;
    let callCount = 0;

    const scheduler = new TranslationScheduler({
      batchSize: 4,
      translateBatch: async (texts) => {
        callCount++;
        if (callCount === 1) {
          return new Promise<string[]>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return texts.map((t) => `NEW:${t}`);
      },
    });

    scheduler.setCues(firstCues, 0);
    scheduler.setCues(secondCues, 0);
    // Resolve stale first promise after track switch
    resolveFirst(['STALE-0', 'STALE-1', 'STALE-2', 'STALE-3']);

    await new Promise((r) => setTimeout(r, 30));

    expect(firstCues[0].translated).toBeUndefined();
    expect(secondCues[0].translated).toBe('NEW:line-0');
    expect(secondCues[1].translated).toBe('NEW:line-1');
  });
});
