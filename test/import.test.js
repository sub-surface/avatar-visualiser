import { describe, expect, it } from 'vitest';
import { readId3, readName } from '../src/audio/tags.js';
import { parseLink, splitTitle } from '../src/audio/soundcloud.js';

describe('names from files', () => {
  it('reads artist and title out of common patterns', () => {
    expect(readName('Forss - Flickermood.mp3')).toEqual({ artist: 'Forss', title: 'Flickermood' });
    expect(readName('03 - Forss - Flickermood.wav')).toEqual({ artist: 'Forss', title: 'Flickermood' });
    expect(readName('07. Night_Drive.flac')).toEqual({ artist: '', title: 'Night Drive' });
    expect(readName('99 Problems.mp3').title).toContain('Problems');
    expect(readName('50 Cent - In Da Club.flac')).toEqual({ artist: '50 Cent', title: 'In Da Club' });
    expect(readName('21 Savage - A Lot.mp3').artist).toBe('21 Savage');
    expect(readName('04 Untrue.mp3').title).toBe('Untrue');
  });

  it('reads an ID3v2.3 tag, and ignores a broken one', () => {
    const frame = (id, text) => {
      const body = [0, ...Buffer.from(text, 'latin1')];
      return [...Buffer.from(id), 0, 0, 0, body.length, 0, 0, ...body];
    };
    const frames = [...frame('TIT2', 'Low Orbit'), ...frame('TPE1', 'Forss'), ...frame('TCON', 'Ambient')];
    const tag = Uint8Array.from([...Buffer.from('ID3'), 3, 0, 0, 0, 0, 0, frames.length, ...frames]);
    expect(readId3(tag)).toMatchObject({ title: 'Low Orbit', artist: 'Forss', genre: 'ambient' });
    expect(readId3(tag.slice(0, 14))).toEqual({});
    expect(readId3(new Uint8Array(3))).toEqual({});
  });
});

describe('soundcloud links', () => {
  it('accepts only soundcloud, and drops tracking', () => {
    expect(parseLink('soundcloud.com/forss/flickermood?si=abc&utm_source=x')).toBe('https://soundcloud.com/forss/flickermood');
    expect(parseLink('https://m.soundcloud.com/forss/flickermood')).toContain('soundcloud.com/forss');
    for (const bad of ['https://evil.com/soundcloud.com/x', 'https://soundcloud.com.evil.com/a', 'hello', 'https://soundcloud.com/', 'javascript:alert(1)']) expect(parseLink(bad)).toBeNull();
  });

  it('splits "Title by Artist"', () => {
    expect(splitTitle('Flickermood by Forss', 'Forss')).toEqual({ title: 'Flickermood', artist: 'Forss' });
    expect(splitTitle('Stand by Me by Ben', 'Ben')).toEqual({ title: 'Stand by Me', artist: 'Ben' });
  });
});
