import test from "node:test";
import assert from "node:assert/strict";
import { SCREEN_PROMPTS } from "../../src/features/ai/aiScreenPrompts.js";
import { GUIDE_TAB_IDS } from "../../src/features/guide/guideContent.js";

test("chaque suggestion vise un écran existant et reste courte", () => {
  for (const [tab, prompts] of Object.entries(SCREEN_PROMPTS)) {
    assert.ok(GUIDE_TAB_IDS.includes(tab), tab);
    assert.ok(prompts.length > 0 && prompts.length <= 3);
    assert.equal(new Set(prompts).size, prompts.length);
    assert.ok(prompts.every((text) => text.length <= 60), tab);
  }
});
