/** tags.js: title, artist, genre and cover from an MP3's ID3v2 tag, else the file name. */
const FRAMES = { TIT2: 'title', TPE1: 'artist', TCON: 'genre', TT2: 'title', TP1: 'artist', TCO: 'genre' };

const synchsafe = (b, i) => ((b[i] & 127) << 21) | ((b[i + 1] & 127) << 14) | ((b[i + 2] & 127) << 7) | (b[i + 3] & 127);
const plain = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

function decodeText(bytes, encoding) {
  const name = encoding === 3 ? 'utf-8' : encoding === 0 ? 'windows-1252' : encoding === 2 ? 'utf-16be' : bytes[0] === 0xfe ? 'utf-16be' : 'utf-16le';
  return new TextDecoder(name).decode(bytes).replace(/^\uFEFF/, '').split('\0')[0].trim();
}

function readPicture(body, old) {
  const wide = body[0] === 1 || body[0] === 2;
  let at = 1;
  let type = '';
  if (old) {
    type = ascii(body, 1, 3).toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';
    at = 4;
  } else {
    while (body[at] && at < body.length) type += String.fromCharCode(body[at++]);
    at++;
  }
  at++; // picture kind
  // Skip the description, which ends in one or two zero bytes.
  while (at < body.length && (body[at] || (wide && body[at + 1]))) at += wide ? 2 : 1;
  at += wide ? 2 : 1;
  if (at >= body.length) return null;
  return new Blob([body.slice(at)], { type: /^image\//.test(type) ? type : 'image/jpeg' });
}

/** @param {Uint8Array} bytes start of the file */
export function readId3(bytes) {
  const tags = {};
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== 'ID3') return tags;
  const version = bytes[3];
  if (version < 2 || version > 4) return tags;
  const end = Math.min(bytes.length, 10 + synchsafe(bytes, 6));
  const old = version === 2;
  const head = old ? 6 : 10;
  let at = 10;
  if (!old && bytes[5] & 0x40) at += version === 4 ? synchsafe(bytes, at) : 4 + plain(bytes, at);
  while (at + head < end && bytes[at]) {
    const id = ascii(bytes, at, old ? 3 : 4);
    const size = old ? (bytes[at + 3] << 16) | (bytes[at + 4] << 8) | bytes[at + 5] : version === 4 ? synchsafe(bytes, at + 4) : plain(bytes, at + 4);
    if (size <= 0 || at + head + size > end) break;
    const body = bytes.subarray(at + head, at + head + size);
    if (FRAMES[id]) tags[FRAMES[id]] = decodeText(body.subarray(1), body[0]);
    else if ((id === 'APIC' || id === 'PIC') && !tags.art) tags.art = readPicture(body, old);
    at += head + size;
  }
  if (tags.genre) tags.genre = tags.genre.replace(/^\(\d+\)/, '').toLowerCase();
  if (/^\d+$/.test(tags.genre ?? '')) delete tags.genre;
  return tags;
}

/** "01 - Artist - Title.mp3" → artist and title. A bare number may be a name: 50 Cent, 21 Savage. */
export function readName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const parts = base.replace(/^(?:\d{1,3}(?:[.)]\s*(?=\D)|\s+[-–—]\s+)|0\d\s+(?=\D))/, '').split(/\s+[-–—]\s+/);
  if (parts.length < 2) return { title: parts[0] || base, artist: '' };
  return { artist: parts[0], title: parts.slice(1).join(' - ') };
}

export async function readTags(file) {
  const named = readName(file.name ?? '');
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (ascii(head, 0, 3) !== 'ID3') return named;
    const tags = readId3(new Uint8Array(await file.slice(0, 10 + synchsafe(head, 6)).arrayBuffer()));
    return { title: tags.title || named.title, artist: tags.artist || (tags.title ? '' : named.artist), genre: tags.genre ?? '', art: tags.art ?? null };
  } catch {
    return named;
  }
}
