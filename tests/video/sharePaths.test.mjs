import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shareTargetFromPath } from "../../src/lib/shareLinks.js";

const ID = "f9688054-800c-40eb-9f85-94bb108ff1b7";

describe("shareTargetFromPath", () => {
  it("reconnaît publication, vidéo et story", () => {
    assert.deepEqual(shareTargetFromPath(`/p-${ID}`), { param: "post", id: ID });
    assert.deepEqual(shareTargetFromPath(`/v-${ID}/`), { param: "video", id: ID });
    assert.deepEqual(shareTargetFromPath(`/s-${ID}`), { param: "story", id: ID });
  });
  it("ignore les autres chemins", () => {
    assert.equal(shareTargetFromPath("/"), null);
    assert.equal(shareTargetFromPath("/x-" + ID), null);
    assert.equal(shareTargetFromPath("/v-court"), null);
  });
});
