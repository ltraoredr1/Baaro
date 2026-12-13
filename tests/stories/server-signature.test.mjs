import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectMediaContentType,
  detectStoryMediaType,
  isCompatibleMediaMime,
  isCompatibleStoryMime,
} from '../../api/_lib/story-media-signature.js';

test('server detects supported image/video container signatures', () => {
  assert.equal(detectStoryMediaType(Uint8Array.from([0xff, 0xd8, 0xff])), 'image/jpeg');
  assert.equal(detectStoryMediaType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'image/png');
  assert.equal(detectStoryMediaType(Buffer.from('GIF89a')), 'image/gif');
  assert.equal(detectStoryMediaType(Buffer.from('RIFF0000WEBP')), 'image/webp');
  assert.equal(detectStoryMediaType(Buffer.from('0000ftypisom')), 'video/mp4');
  assert.equal(detectStoryMediaType(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3])), 'video/webm');
  assert.equal(detectStoryMediaType(Buffer.from('0000ftypavif')), 'image/avif');
  assert.equal(detectStoryMediaType(Buffer.from('0000ftypheic')), null);
  assert.equal(detectStoryMediaType(Buffer.from('0000ftypzzzz')), null);
  assert.equal(detectStoryMediaType(Buffer.from('<svg/>')), null);
});

test('server requires MIME to match detected content, with documented aliases', () => {
  assert.equal(isCompatibleStoryMime('image/jpeg', 'image/jpg'), true);
  assert.equal(isCompatibleStoryMime('video/mp4', 'video/quicktime'), true);
  assert.equal(isCompatibleStoryMime('image/png', 'application/octet-stream'), true);
  assert.equal(isCompatibleStoryMime('video/webm', 'video/mp4'), false);
  assert.equal(isCompatibleStoryMime(null, 'image/png'), false);
});

test('server detects signatures for non-Story media folders', () => {
  assert.equal(detectMediaContentType(Buffer.from('RIFF0000WAVE')), 'audio/wav');
  assert.equal(detectMediaContentType(Buffer.from('RIFF0000AVI ')), 'video/x-msvideo');
  assert.equal(detectMediaContentType(Buffer.from('OggS0000')), 'audio/ogg');
  assert.equal(detectMediaContentType(Buffer.from('ID3\u0004\u0000\u0000')), 'audio/mpeg');
  assert.equal(detectMediaContentType(Buffer.from([0xff, 0xf1, 0x50, 0x80])), 'audio/aac');
  assert.equal(detectMediaContentType(Buffer.from('0000ftypqt  ')), 'video/quicktime');
  assert.equal(detectMediaContentType(Buffer.from('0000ftypM4V ')), 'video/x-m4v');
  assert.equal(detectMediaContentType(Buffer.from('0000ftyp3gp5')), 'video/3gpp');
  assert.equal(detectMediaContentType(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x85, ...Buffer.from('webm')])), 'video/webm');
  assert.equal(detectMediaContentType(Buffer.from('<script>alert(1)</script>')), null);
});

test('server rejects declared media types that do not match the file signature', () => {
  assert.equal(isCompatibleMediaMime('image/jpeg', 'image/jpeg'), true);
  assert.equal(isCompatibleMediaMime('audio/wav', 'audio/x-wav'), true);
  assert.equal(isCompatibleMediaMime('video/mp4', 'audio/mp4'), true);
  assert.equal(isCompatibleMediaMime('video/x-m4v', 'video/mp4'), true);
  assert.equal(isCompatibleMediaMime('video/x-msvideo', 'video/mp4'), false);
  assert.equal(isCompatibleMediaMime(null, 'image/png'), false);
  assert.equal(isCompatibleMediaMime('image/png', 'application/octet-stream'), false);
});
