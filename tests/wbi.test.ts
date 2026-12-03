import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  extractWbiKeyFromUrl,
  getMixinKey,
  md5,
  MIXIN_KEY_ENC_TAB,
  signWbiParams,
} from '../src/core/wbi';

describe('WBI signing and RFC 1321 MD5', () => {
  it('matches Node crypto MD5 for ASCII and UTF-8 Chinese inputs', () => {
    const vectors = [
      '',
      'a',
      'abc',
      'message digest',
      'abcdefghijklmnopqrstuvwxyz',
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      '欢迎来到Bilibili字幕翻译',
    ];
    for (const v of vectors) {
      const expected = crypto.createHash('md5').update(v, 'utf8').digest('hex');
      expect(md5(v)).toBe(expected);
    }
  });

  it('has a valid 64-element permutation table', () => {
    expect(MIXIN_KEY_ENC_TAB.length).toBe(64);
    expect(new Set(MIXIN_KEY_ENC_TAB).size).toBe(64);
  });

  it('extracts imgKey and subKey from Bilibili nav URLs', () => {
    expect(
      extractWbiKeyFromUrl(
        'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png'
      )
    ).toBe('7cd084941338484aae1ad9425b84077c');
    expect(
      extractWbiKeyFromUrl(
        'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'
      )
    ).toBe('4932caff0ff746eab6f01bf08b70ac45');
  });

  it('computes deterministic mixin key and valid w_rid signature', () => {
    const imgKey = '7cd084941338484aae1ad9425b84077c';
    const subKey = '4932caff0ff746eab6f01bf08b70ac45';
    const mixin = getMixinKey(imgKey, subKey);
    expect(mixin).toHaveLength(32);
    expect(mixin).toBe('ea1db124af3c7062474693fa704f4ff8');

    const signed = signWbiParams(
      { bvid: 'BV1Rs421u7C4', cid: 1560156670, note: "hello!'()*world" },
      imgKey,
      subKey,
      1702204169
    );

    const expectedQuery = 'bvid=BV1Rs421u7C4&cid=1560156670&note=helloworld&wts=1702204169';
    const expectedRid = crypto
      .createHash('md5')
      .update(expectedQuery + mixin, 'utf8')
      .digest('hex');

    expect(signed).toBe(`${expectedQuery}&w_rid=${expectedRid}`);
  });
});
