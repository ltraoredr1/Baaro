import test from "node:test";
import assert from "node:assert/strict";
import { createVideoChunkSink } from "../../src/features/videos/utils/videoChunkSink.js";

test("writes chunks sequentially and returns no in-memory blob", async () => {
  const written = [];
  const sink = createVideoChunkSink({
    writer: {
      async write(chunk) {
        await new Promise((resolve) => setTimeout(resolve, 2));
        written.push(await chunk.text());
      },
    },
  });

  sink.add(new Blob(["first"]));
  sink.add(new Blob(["second"]));
  const result = await sink.finish("video/webm");

  assert.deepEqual(written, ["first", "second"]);
  assert.deepEqual(result, { blob: null, streamed: true });
});

test("rejects when storage backpressure exceeds its bounded queue", async () => {
  const failures = [];
  const sink = createVideoChunkSink({
    writer: { async write() { await new Promise((resolve) => setTimeout(resolve, 20)); } },
    maxPendingBytes: 5,
    onFailure: (error) => failures.push(error),
  });

  sink.add(new Blob(["1234"]));
  sink.add(new Blob(["56"]));

  await assert.rejects(() => sink.flush(), /stockage ne suit pas/);
  assert.equal(failures.length, 1);
});

test("bounds the in-memory fallback for browsers without native streaming", async () => {
  const sink = createVideoChunkSink({ maxBufferedBytes: 5 });
  sink.add(new Blob(["1234"]));
  sink.add(new Blob(["56"]));

  await assert.rejects(() => sink.finish("video/webm"), /trop volumineuse pour la mémoire/);
});

test("propagates storage failures from fragment writes", async () => {
  const sink = createVideoChunkSink({
    writer: { async write() { throw new Error("disk full"); } },
  });
  sink.add(new Blob(["data"]));

  await assert.rejects(() => sink.finish("video/mp4"), /disk full/);
});
