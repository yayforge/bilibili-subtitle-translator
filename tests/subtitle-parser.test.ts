import { describe, expect, it } from 'vitest';
import {
  detectAndParseSubtitle,
  exportToSrt,
  exportToVtt,
  parseAss,
  parseBccJson,
  parseSrtOrVtt,
} from '../src/core/parsers/subtitle-parser';

describe('Subtitle Parsers & Exporters', () => {
  it('parses Bilibili BCC JSON and sorts cues by start time', () => {
    const bcc = {
      body: [
        { from: 5.5, to: 8.1, content: '第二句' },
        { from: 0.2, to: 2.45, content: '欢迎来到本期视频' },
        { from: 3.0, to: 4.0, content: '   ' }, // ignored empty
      ],
    };

    const cues = parseBccJson(bcc);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ id: 0, start: 0.2, end: 2.45, original: '欢迎来到本期视频' });
    expect(cues[1]).toMatchObject({ id: 1, start: 5.5, end: 8.1, original: '第二句' });
  });

  it('parses SRT and WebVTT formats cleanly', () => {
    const srt = `1
00:00:01,250 --> 00:00:03,500
Olá mundo!
Segunda linha

2
00:01:02,000 --> 00:01:05,750
<i>Texto formatado</i>
`;
    const cues = parseSrtOrVtt(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0].start).toBeCloseTo(1.25);
    expect(cues[0].end).toBeCloseTo(3.5);
    expect(cues[0].original).toBe('Olá mundo!\nSegunda linha');
    expect(cues[1].start).toBeCloseTo(62);
    expect(cues[1].original).toBe('Texto formatado');

    const vtt = `WEBVTT

00:10.500 --> 00:12.000
Short VTT timestamp
`;
    const vttCues = parseSrtOrVtt(vtt);
    expect(vttCues).toHaveLength(1);
    expect(vttCues[0].start).toBeCloseTo(10.5);
    expect(vttCues[0].original).toBe('Short VTT timestamp');
  });

  it('parses ASS format stripping override tags and preserving commas', () => {
    const ass = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:02.10,0:00:04.50,Default,,0,0,0,,{\\an2\\pos(500,900)}Hello, world!\\NLine two
`;
    const cues = parseAss(ass);
    expect(cues).toHaveLength(1);
    expect(cues[0].start).toBeCloseTo(2.1);
    expect(cues[0].end).toBeCloseTo(4.5);
    expect(cues[0].original).toBe('Hello, world!\nLine two');
  });

  it('auto-detects subtitle formats', () => {
    const jsonRaw = JSON.stringify({ body: [{ from: 1, to: 2, content: 'Auto BCC' }] });
    expect(detectAndParseSubtitle(jsonRaw, 'https://aisubtitle.hdslb.com/abc.json')[0].original).toBe(
      'Auto BCC'
    );
  });

  it('exports cues to SRT and VTT in dual and translated modes', () => {
    const cues = [
      { id: 0, start: 1.25, end: 3.4, original: '你好', translated: 'Olá' },
    ];

    const srtDual = exportToSrt(cues, 'dual');
    expect(srtDual).toContain('00:00:01,250 --> 00:00:03,400');
    expect(srtDual).toContain('Olá\n你好');

    const vttTrans = exportToVtt(cues, 'translated');
    expect(vttTrans.startsWith('WEBVTT')).toBe(true);
    expect(vttTrans).toContain('00:00:01.250 --> 00:00:03.400');
    expect(vttTrans).toContain('Olá');
    expect(vttTrans).not.toContain('你好');
  });
});
