import type { SubtitleCue } from '../types';

export interface BccBodyItem {
  from: number;
  to: number;
  sid?: number;
  content: string;
}

export interface BccPayload {
  body?: BccBodyItem[];
}

function cleanText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export function normalizeCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.original.length > 0)
    .map((c) => ({
      ...c,
      end: c.end < c.start ? c.start + 0.5 : c.end,
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((c, idx) => ({
      ...c,
      id: idx,
    }));
}

export function parseBccJson(payload: BccPayload | string): SubtitleCue[] {
  const data: BccPayload = typeof payload === 'string' ? JSON.parse(payload) : payload;
  if (!data || !Array.isArray(data.body)) {
    return [];
  }
  const cues: SubtitleCue[] = [];
  for (let i = 0; i < data.body.length; i++) {
    const item = data.body[i];
    if (!item || typeof item.content !== 'string') continue;
    const text = cleanText(item.content);
    if (!text) continue;
    cues.push({
      id: i,
      start: Number(item.from),
      end: Number(item.to),
      original: text,
    });
  }
  return normalizeCues(cues);
}

function parseTimestampToSeconds(ts: string): number {
  const cleaned = ts.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    return m * 60 + s;
  }
  return Number.NaN;
}

export function parseSrtOrVtt(text: string): SubtitleCue[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE') || lines[0].startsWith('STYLE')) {
      continue;
    }

    let timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;

    const timeLine = lines[timeLineIdx];
    const match = timeLine.match(
      /((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{1,3})/
    );
    if (!match) continue;

    const start = parseTimestampToSeconds(match[1]);
    const end = parseTimestampToSeconds(match[2]);
    const content = cleanText(lines.slice(timeLineIdx + 1).join('\n'));
    if (!content) continue;

    cues.push({
      id: cues.length,
      start,
      end,
      original: content,
    });
  }

  return normalizeCues(cues);
}

export function parseAss(text: string): SubtitleCue[] {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const cues: SubtitleCue[] = [];

  let startIdx = 1;
  let endIdx = 2;
  let textIdx = 9;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('Format:')) {
      const fields = line
        .slice('Format:'.length)
        .split(',')
        .map((f) => f.trim().toLowerCase());
      const s = fields.indexOf('start');
      const e = fields.indexOf('end');
      const t = fields.indexOf('text');
      if (s >= 0 && e >= 0 && t >= 0) {
        startIdx = s;
        endIdx = e;
        textIdx = t;
      }
      continue;
    }

    if (!line.startsWith('Dialogue:')) continue;
    const payload = line.slice('Dialogue:'.length).trim();

    // Split only up to textIdx commas so commas inside subtitle text are preserved
    const parts: string[] = [];
    let currentPos = 0;
    for (let i = 0; i < textIdx; i++) {
      const comma = payload.indexOf(',', currentPos);
      if (comma < 0) break;
      parts.push(payload.slice(currentPos, comma).trim());
      currentPos = comma + 1;
    }
    parts.push(payload.slice(currentPos));

    if (parts.length <= textIdx) continue;
    const start = parseTimestampToSeconds(parts[startIdx]);
    const end = parseTimestampToSeconds(parts[endIdx]);
    const rawContent = parts[textIdx]
      .replace(/\{[^}]*\}/g, '') // strip ASS override tags {\pos(...)}
      .replace(/\\N|\\n/g, '\n')
      .replace(/\\h/g, ' ');

    const content = cleanText(rawContent);
    if (!content) continue;

    cues.push({
      id: cues.length,
      start,
      end,
      original: content,
    });
  }

  return normalizeCues(cues);
}

export function detectAndParseSubtitle(raw: unknown, hint = ''): SubtitleCue[] {
  if (raw && typeof raw === 'object') {
    return parseBccJson(raw as BccPayload);
  }
  if (typeof raw !== 'string') return [];

  const trimmed = raw.trim();
  if (!trimmed) return [];

  const lowerHint = hint.toLowerCase();
  if (trimmed.startsWith('{') || lowerHint.includes('json')) {
    try {
      return parseBccJson(trimmed);
    } catch {
      // Fall through to text formats
    }
  }

  if (
    trimmed.includes('[Events]') ||
    trimmed.includes('Dialogue:') ||
    lowerHint.endsWith('.ass') ||
    lowerHint.endsWith('.ssa')
  ) {
    return parseAss(trimmed);
  }

  return parseSrtOrVtt(trimmed);
}

function formatTimestamp(seconds: number, decimalSep: ',' | '.'): string {
  const safe = Math.max(0, seconds);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);

  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${decimalSep}${String(ms).padStart(3, '0')}`;
}

function formatCueBody(
  cue: SubtitleCue,
  mode: 'dual' | 'translated' | 'original'
): string {
  if (mode === 'original') return cue.original;
  if (mode === 'translated') return cue.translated || cue.original;
  if (cue.translated && cue.translated !== cue.original) {
    return `${cue.translated}\n${cue.original}`;
  }
  return cue.original;
}

export function exportToSrt(
  cues: SubtitleCue[],
  mode: 'dual' | 'translated' | 'original' = 'dual'
): string {
  return cues
    .map((cue, idx) => {
      const start = formatTimestamp(cue.start, ',');
      const end = formatTimestamp(cue.end, ',');
      return `${idx + 1}\n${start} --> ${end}\n${formatCueBody(cue, mode)}`;
    })
    .join('\n\n')
    .concat('\n');
}

export function exportToVtt(
  cues: SubtitleCue[],
  mode: 'dual' | 'translated' | 'original' = 'dual'
): string {
  const body = cues
    .map((cue, idx) => {
      const start = formatTimestamp(cue.start, '.');
      const end = formatTimestamp(cue.end, '.');
      return `${idx + 1}\n${start} --> ${end}\n${formatCueBody(cue, mode)}`;
    })
    .join('\n\n');

  return `WEBVTT\n\n${body}\n`;
}
