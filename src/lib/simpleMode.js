/**
 * BAARO — Mode simple (gros boutons, peu d'onglets, lecture à voix haute).
 * Indépendant des réglages cloud : stocké sur l'appareil, marche aussi en invité.
 */
import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { TextToSpeech } from "@capacitor-community/text-to-speech";

const KEY = "baaro_simple_mode";
const EVENT = "baaro:simple-mode";

export function isSimpleMode() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function applyAttr(on) {
  try {
    const root = document.documentElement;
    if (on) root.setAttribute("data-baaro-simple", "1");
    else root.removeAttribute("data-baaro-simple");
  } catch {
    /* ignore */
  }
}

export function setSimpleMode(on) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  applyAttr(on);
  try {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: !!on }));
  } catch {
    /* ignore */
  }
}

export function initSimpleMode() {
  applyAttr(isSimpleMode());
}

export function useSimpleMode() {
  const [on, setOn] = useState(isSimpleMode);
  useEffect(() => {
    const sync = () => setOn(isSimpleMode());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return [on, setSimpleMode];
}

/* ------------------------------------------------------------------ */
/* Lecture à voix haute                                                */
/* ------------------------------------------------------------------ */

// Langues pour lesquelles les téléphones ont une voix. Pour bm, nqo, boz,
// dog, snk il n'y a pas de voix : on ne lit pas (une voix française
// prononcerait n'importe quoi).
const TTS_LANG = {
  fr: "fr-FR",
  en: "en-US",
  ar: "ar-SA",
  pt: "pt-PT",
  es: "es-ES",
  sw: "sw-KE",
  ha: "ha-NG",
  wo: "wo-SN",
  ff: "ff-SN",
};

const NATIVE_TTS = new Set(["fr", "en", "ar", "pt", "es", "sw"]);

function baseLang(code) {
  return String(code || "fr").toLowerCase().split("-")[0];
}

export function canSpeak(uiLang) {
  const base = baseLang(uiLang);
  const tag = TTS_LANG[base];
  if (!tag) return false;
  if (Capacitor.isNativePlatform()) return NATIVE_TTS.has(base);
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    // Liste vide = voix pas encore chargées : on laisse le bouton visible.
    if (!voices.length) return NATIVE_TTS.has(base);
    return voices.some((v) => String(v.lang || "").toLowerCase().startsWith(base));
  } catch {
    return false;
  }
}

let speaking = false;
const listeners = new Set();

function setSpeaking(v) {
  speaking = v;
  listeners.forEach((fn) => {
    try {
      fn(v);
    } catch {
      /* ignore */
    }
  });
}

export function isSpeaking() {
  return speaking;
}

export function onSpeakingChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function stopSpeaking() {
  try {
    if (Capacitor.isNativePlatform()) TextToSpeech.stop().catch(() => {});
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    /* ignore */
  }
  setSpeaking(false);
}

export function cleanForSpeech(text, max = 700) {
  let t = String(text || "")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}]/gu, " ")
    .replace(/[•·|▪►→]/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > max) {
    t = t.slice(0, max);
    const cut = Math.max(t.lastIndexOf(". "), t.lastIndexOf("? "), t.lastIndexOf("! "));
    t = cut > 200 ? t.slice(0, cut + 1) : t.slice(0, t.lastIndexOf(" "));
  }
  return t;
}

export async function speak(text, uiLang) {
  const base = baseLang(uiLang);
  const lang = TTS_LANG[base];
  const clean = cleanForSpeech(text);
  if (!lang || !clean) return false;

  stopSpeaking();
  setSpeaking(true);

  try {
    if (Capacitor.isNativePlatform()) {
      await TextToSpeech.speak({ text: clean, lang, rate: 0.9, pitch: 1, volume: 1 });
      setSpeaking(false);
      return true;
    }
    if (!("speechSynthesis" in window)) {
      setSpeaking(false);
      return false;
    }
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = lang;
    u.rate = 0.9;
    const voice = (window.speechSynthesis.getVoices() || []).find((v) =>
      String(v.lang || "").toLowerCase().startsWith(base)
    );
    if (voice) u.voice = voice;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    setSpeaking(false);
    return false;
  }
}
