import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { copyTextToClipboard, videoShareUrl } from "../../src/lib/shareLinks.js";

describe("videoShareUrl", () => {
  it("crée un lien racine avec l’identifiant vidéo dans la query", () => {
    assert.equal(
      videoShareUrl("https://baaro-xi.vercel.app", "video-123"),
      "https://baaro-xi.vercel.app/?video=video-123"
    );
  });

  it("normalise l’origine et encode l’identifiant sans altérer le lien", () => {
    assert.equal(
      videoShareUrl("https://example.test/app/", "id avec&symbole"),
      "https://example.test/?video=id+avec%26symbole"
    );
  });

  it("refuse un identifiant vide ou une origine non HTTP(S)", () => {
    assert.throws(() => videoShareUrl("https://example.test", "  "), TypeError);
    assert.throws(() => videoShareUrl("ftp://example.test", "video-123"), TypeError);
  });
});

describe("copyTextToClipboard", () => {
  it("utilise le repli compatible WebView si la permission du presse-papiers échoue", async () => {
    const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    let copied = false;
    let removed = false;
    let appended;
    const textarea = {
      value: "",
      style: {},
      setAttribute() {},
      focus() {},
      select() {},
      setSelectionRange() {},
      remove() { removed = true; },
    };
    const documentStub = {
      activeElement: null,
      body: { appendChild(element) { appended = element; } },
      createElement() { return textarea; },
      execCommand(command) {
        copied = command === "copy";
        return copied;
      },
    };

    try {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { clipboard: { writeText: async () => { throw new Error("permission denied"); } } },
      });
      Object.defineProperty(globalThis, "document", { configurable: true, value: documentStub });
      assert.equal(await copyTextToClipboard("https://example.test/?video=123"), true);
      assert.equal(appended.value, "https://example.test/?video=123");
      assert.equal(copied, true);
      assert.equal(removed, true);
    } finally {
      if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
      else delete globalThis.navigator;
      if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
      else delete globalThis.document;
    }
  });
});
