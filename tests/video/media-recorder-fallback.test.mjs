import test from "node:test";
import assert from "node:assert/strict";
import {
  createRecorderWithFallback,
  getSupportedRecorderTypes,
} from "../../src/features/videos/utils/mediaRecorderFallback.js";

const MP4 = "video/mp4";
const WEBM = "video/webm";

class RecorderWithBrokenMp4 {
  static isTypeSupported(type) {
    return type === MP4 || type === WEBM;
  }

  constructor(_stream, options) {
    if (options.mimeType === MP4) throw new TypeError("MP4 encoder unavailable");
    this.mimeType = options.mimeType;
    this.options = options;
  }
}

test("falls back when a browser advertises a codec but cannot instantiate it", () => {
  const candidates = getSupportedRecorderTypes(RecorderWithBrokenMp4, [MP4, WEBM]);
  const result = createRecorderWithFallback("stream", RecorderWithBrokenMp4, candidates, {
    videoBitsPerSecond: 3500000,
  });

  assert.equal(result.mimeType, WEBM);
  assert.equal(result.recorder.mimeType, WEBM);
  assert.equal(result.recorder.options.videoBitsPerSecond, 3500000);
});

test("ignores types that fail support detection and reports exhausted fallbacks", () => {
  class RecorderWithThrowingProbe {
    static isTypeSupported(type) {
      if (type === MP4) throw new Error("probe failed");
      return type === WEBM;
    }

    constructor() {
      throw new Error("constructor failed");
    }
  }

  assert.deepEqual(
    getSupportedRecorderTypes(RecorderWithThrowingProbe, [MP4, WEBM]),
    [WEBM],
  );
  assert.throws(
    () => createRecorderWithFallback("stream", RecorderWithThrowingProbe, [WEBM]),
    /Aucun format vidéo compatible/,
  );
});
