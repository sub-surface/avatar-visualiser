/**
 * soundcloud.js: what a SoundCloud link can give us in a browser: title, artist and
 * artwork, plus their own player. They don't hand out the audio itself, so visuals
 * listen to the tab, and a rendered video needs the audio file.
 */
const OEMBED = 'https://soundcloud.com/oembed';
const WIDGET = 'https://w.soundcloud.com/player/api.js';

export function parseLink(text) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host !== 'soundcloud.com' && host !== 'on.soundcloud.com' && host !== 'snd.sc') return null;
  if (url.pathname.length < 2) return null;
  url.protocol = 'https:';
  url.hash = '';
  // Tracking parameters aren't needed; private share tokens live in the path.
  url.search = '';
  return url.href;
}

/** oEmbed titles arrive as "Title by Artist". */
export function splitTitle(title = '', author = '') {
  const tail = ` by ${author}`;
  if (author && title.endsWith(tail)) return { title: title.slice(0, -tail.length), artist: author };
  const dash = title.match(/^(.{1,80}?)\s+[-–—]\s+(.+)$/);
  if (!author && dash) return { artist: dash[1], title: dash[2] };
  return { title, artist: author };
}

export async function lookUp(text) {
  const link = parseLink(text);
  if (!link) throw new Error('That doesn’t look like a SoundCloud link.');
  let response;
  try {
    response = await fetch(`${OEMBED}?format=json&url=${encodeURIComponent(link)}`);
  } catch {
    throw new Error('SoundCloud could not be reached.');
  }
  if (!response.ok) throw new Error(response.status === 404 ? 'SoundCloud has no public track at that link.' : `SoundCloud answered with an error (${response.status}).`);
  const data = await response.json();
  const names = splitTitle(String(data.title ?? ''), String(data.author_name ?? ''));
  let art = null;
  if (/^https:\/\/[a-z0-9-]+\.sndcdn\.com\//.test(data.thumbnail_url ?? '')) {
    try {
      const image = await fetch(data.thumbnail_url);
      if (image.ok) art = await image.blob();
    } catch { /* the sleeve is optional */ }
  }
  return { link, ...names, art };
}

let widgetScript = null;
function loadWidget() {
  widgetScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = WIDGET;
    script.onload = () => resolve(window.SC);
    script.onerror = () => { widgetScript = null; reject(new Error('The SoundCloud player could not be loaded.')); };
    document.head.append(script);
  });
  return widgetScript;
}

/** Put SoundCloud's own player in `host`. Returns a small remote control. */
export async function mountPlayer(host, link) {
  const SC = await loadWidget();
  const frame = document.createElement('iframe');
  frame.title = 'SoundCloud player';
  frame.allow = 'autoplay; encrypted-media';
  frame.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(link)}&auto_play=false&hide_related=true&show_comments=false&visual=false`;
  host.replaceChildren(frame);
  const widget = SC.Widget(frame);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The SoundCloud player did not respond.')), 12000);
    widget.bind(SC.Widget.Events.READY, () => { clearTimeout(timer); resolve(); });
  });
  return {
    play: () => widget.play(),
    pause: () => widget.pause(),
    remove: () => frame.remove(),
  };
}
