import test from "node:test";
import assert from "node:assert/strict";
import { notificationDispatchUrl } from "../../api/_lib/notification-routing.js";
import { notificationTargetUrl } from "../../src/lib/openNotificationTarget.js";

const STORY_TYPES = [
  "new_story",
  "story_reaction",
  "story_reply",
  "story_mention",
  "story_question_answer",
  "story_poll_vote",
  "story_share",
];
const STORY_ID = "story / with spaces";

test("le répartiteur push ouvre chaque notification story sur sa story", () => {
  for (const type of STORY_TYPES) {
    assert.equal(
      notificationDispatchUrl({ type, source_id: STORY_ID, actor_id: "actor" }),
      `/?story=${encodeURIComponent(STORY_ID)}`,
      type
    );
  }
});

test("le tiroir ouvre chaque notification story sur sa story", () => {
  for (const type of STORY_TYPES) {
    assert.equal(
      notificationTargetUrl({ type, source_id: STORY_ID, actor_id: "actor" }),
      `/?story=${encodeURIComponent(STORY_ID)}`,
      type
    );
  }
});

test("les autres cibles gardent leur destination", () => {
  assert.equal(
    notificationDispatchUrl({ type: "missed_call", source_id: "conversation/id" }),
    "/?open_message=1&conversation=conversation%2Fid"
  );
  assert.equal(
    notificationTargetUrl({ type: "video_like", source_id: "video/id" }),
    "/?video=video/id"
  );
  assert.equal(
    notificationTargetUrl({ type: "shop_order", source_id: "order", actor_id: "actor" }),
    "/?open_shop=orders"
  );
});
