export const baaroLogo = "/brand/baaro-logo.png";

// Création de vidéo à partir de photos / texte (100 % navigateur)
export const CANVAS_W = 720;
export const CANVAS_H = 1280;
export const TEXT_MAX = 280;
export const SCROLL_TEXT_MAX = 3000;
// Vitesses du texte défilant, en mots par minute.
export const SCROLL_SPEEDS = [
  [110, "Lente"],
  [150, "Normale"],
  [200, "Rapide"],
];
export const MAX_PHOTOS = 10;
export const MAX_PHOTO_BYTES = 40 * 1024 * 1024;

export const TEXT_THEMES = [
  ["#f59e0b", "#b45309"],
  ["#ec4899", "#7c3aed"],
  ["#06b6d4", "#1d4ed8"],
  ["#22c55e", "#065f46"],
  ["#1f2937", "#000000"],
  ["#ef4444", "#7f1d1d"],
  ["#8b5cf6", "#1e1b4b"],
  ["#14b8a6", "#0f172a"],
];
// [clé, libellé, graisse, famille]
export const TEXT_FONTS = [
  ["modern", "Moderne", 800, "system-ui, -apple-system, sans-serif"],
  ["serif", "Classique", 700, "Georgia, 'Noto Serif', serif"],
  ["mono", "Machine", 700, "ui-monospace, 'Courier New', monospace"],
  ["poster", "Affiche", 900, "Impact, 'sans-serif-condensed', sans-serif"],
];
export const TEXT_ANIMATIONS = [
  ["fade", "Fondu"],
  ["type", "Machine à écrire"],
  ["rise", "Montée"],
];
export const TEXT_DURATIONS = [0, 5, 10, 15, 30, 60, 90, 180]; // secondes ; 0 = automatique
export const PHOTO_SECONDS = [2, 3, 5, 7, 10, 15, 30];
export const PHOTO_TRANSITIONS = [
  ["fade", "Fondu"],
  ["slide", "Glissement"],
  ["zoom", "Zoom"],
  ["black", "Fondu noir"],
  ["up", "Montée"],
  ["flash", "Flash"],
  ["cut", "Coupe nette"],
];
export const PHOTO_MOTIONS = [
  ["cinema", "Cinéma"],
  ["zoom", "Zoom avant"],
  ["pan", "Panoramique"],
  ["none", "Fixe"],
];
export const PHOTO_FITS = [
  ["auto", "Cadrage auto"],
  ["fill", "Plein écran"],
  ["fit", "Photo entière"],
];

export const PHOTO_PRESETS = [
  {
    key: "cinema",
    label: "Cinéma",
    transition: "fade",
    motion: "cinema",
    fit: "auto",
    seconds: 5,
  },
  {
    key: "dynamic",
    label: "Dynamique",
    transition: "slide",
    motion: "pan",
    fit: "fill",
    seconds: 3,
  },
  {
    key: "calm",
    label: "Calme",
    transition: "black",
    motion: "none",
    fit: "fit",
    seconds: 7,
  },
  {
    key: "story",
    label: "Story",
    transition: "zoom",
    motion: "zoom",
    fit: "fill",
    seconds: 3,
  },
];

export const CAPTION_POSITIONS = [
  ["bottom", "Bas"],
  ["center", "Centre"],
  ["top", "Haut"],
];
export const CAPTION_MAX = 90;
export const TEXT_COLORS = [
  ["#ffffff", "Blanc"],
  ["#fde047", "Jaune"],
  ["#f9a8d4", "Rose"],
  ["#86efac", "Vert"],
];
export const TEXT_SIZES = [
  [0.8, "Petit"],
  [1, "Normal"],
  [1.3, "Grand"],
];
export const PHOTO_FOCUS = [
  [null, "Auto"],
  [-1, "Haut / gauche"],
  [0, "Centre"],
  [1, "Bas / droite"],
];
export const SOUND_STARTS = [
  [0, "Début"],
  [15, "15 s"],
  [30, "30 s"],
  [60, "1 min"],
  [120, "2 min"],
];
