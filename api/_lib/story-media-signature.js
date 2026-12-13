const ascii = (bytes, start, text) => [...text].every((char, i) => bytes[start + i] === char.charCodeAt(0));
const asciiContains = (bytes, text) => {
  for (let i = 0; i <= bytes.length - text.length; i += 1) {
    if (ascii(bytes, i, text)) return true;
  }
  return false;
};
const VIDEO_BRANDS = ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'M4V ', 'qt  ', '3gp4', '3gp5', '3g2a', 'avc1', 'MSNV', 'dash'];

/** Détecte uniquement des conteneurs média inertes pris en charge par Stories. */
export function detectStoryMediaType(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input || []);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 'PNG') && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 6 && ascii(b, 0, 'GIF8') && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'image/webp';
  if (b.length >= 12 && ascii(b, 4, 'ftyp')) {
    if (ascii(b, 8, 'avif') || ascii(b, 8, 'avis') ||
        (b.length >= 20 && (ascii(b, 16, 'avif') || ascii(b, 16, 'avis')))) return 'image/avif';
    if (['heic', 'heix', 'hevc', 'mif1', 'msf1'].some((brand) => ascii(b, 8, brand))) return null;
    if ([8, 16, 20, 24].some((offset) =>
      b.length >= offset + 4 && VIDEO_BRANDS.some((brand) => ascii(b, offset, brand)))) return 'video/mp4';
    return null;
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  return null;
}

/** Détecte la signature réelle d’un fichier accepté par les uploads publics. */
export function detectMediaContentType(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input || []);

  if (b.length >= 12 && ascii(b, 4, 'ftyp')) {
    const brands = [8, 16, 20, 24].filter((offset) => b.length >= offset + 4);
    if (brands.some((offset) => ['3gp4', '3gp5', '3g2a'].some((brand) => ascii(b, offset, brand)))) return 'video/3gpp';
    if (brands.some((offset) => ascii(b, offset, 'M4V '))) return 'video/x-m4v';
    if (brands.some((offset) => ascii(b, offset, 'qt  '))) return 'video/quicktime';
  }

  const storyType = detectStoryMediaType(b);
  if (storyType) return storyType;

  if (b.length >= 12 && ascii(b, 0, 'RIFF')) {
    if (ascii(b, 8, 'WAVE')) return 'audio/wav';
    if (ascii(b, 8, 'AVI ')) return 'video/x-msvideo';
  }
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    if (asciiContains(b, 'webm')) return 'video/webm';
    if (asciiContains(b, 'matroska')) return 'video/x-matroska';
    return null;
  }
  if (b.length >= 4 && ascii(b, 0, 'OggS')) return 'audio/ogg';
  if (b.length >= 3 && ascii(b, 0, 'ID3')) return 'audio/mpeg';
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'audio/aac';
  if (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 &&
      ((b[1] >> 3) & 0x03) !== 0x01 && ((b[1] >> 1) & 0x03) !== 0) return 'audio/mpeg';
  return null;
}

export function isCompatibleMediaMime(detected, declared, { allowOctetStream = false } = {}) {
  if (!detected) return false;
  const mime = String(declared || '').split(';')[0].trim().toLowerCase();
  if (allowOctetStream && mime === 'application/octet-stream') return true;
  const mp4Family = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v']);
  if (mp4Family.has(mime) && mp4Family.has(detected)) return true;
  const aliases = {
    'image/jpg': 'image/jpeg',
    'audio/x-wav': 'audio/wav',
    'audio/mp4': 'video/mp4',
    'audio/webm': 'video/webm',
  };
  return (aliases[mime] || mime) === detected;
}

export function isCompatibleStoryMime(detected, declared) {
  const mime = String(declared || '').split(';')[0].trim().toLowerCase();
  const aliases = {
    'video/quicktime': 'video/mp4',
    'video/x-m4v': 'video/mp4',
  };
  return isCompatibleMediaMime(detected, aliases[mime] || mime, { allowOctetStream: true });
}
