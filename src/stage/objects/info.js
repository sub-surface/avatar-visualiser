/**
 * Framing and naming for each object. Radius is the bounding sphere at size 1.
 * Turning, `flat` ones linger on both faces and skip past their edges; ones with
 * a `front` linger there and hurry round the back.
 */
export const OBJECT_INFO = Object.freeze({
  none: { label: 'none', radius: 2.6, az: 0, el: 6 },
  disc: { label: 'compact disc', radius: 2.35, az: 24, el: 12, flat: true },
  vinyl: { label: 'vinyl', radius: 2.35, az: 22, el: 16, flat: true },
  cassette: { label: 'cassette', radius: 2.35, az: 22, el: 10, flat: true },
  minidisc: { label: 'minidisc', radius: 2.1, az: 24, el: 12, flat: true },
  cartridge: { label: 'cartridge', radius: 2.15, az: 26, el: 10, flat: true },
  card: { label: 'memory card', radius: 2.05, az: 28, el: 14, flat: true },
  floppy: { label: 'floppy', radius: 2.2, az: 24, el: 12, flat: true },
  phone: { label: 'flip phone', radius: 2.8, az: 24, el: 8, front: true },
  crt: { label: 'television', radius: 2.42, az: 24, el: 10, front: true },
  speaker: { label: 'speaker', radius: 2.32, az: 28, el: 8, front: true },
  star: { label: 'star', radius: 2.4, az: 16, el: 8 },
  blob: { label: 'mercury', radius: 2.3, az: 0, el: 6 },
  bust: { label: 'avatar', radius: 2.8, az: 26, el: 4 },
  custom: { label: 'your model', radius: 2.5, az: 28, el: 12 },
});
