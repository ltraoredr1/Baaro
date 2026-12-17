import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

const required = [
  "capacitor.config.json",
  "src/lib/nativeCapabilities.js",
  "src/lib/nativeBootstrap.js",
  "src/lib/secureScreen.js",
  "src/lib/pushNotifications.js",
  "native-plugins/nearby/android/src/main/java/com/baaro/nearby/NearbyChatPlugin.kt",
  "android/app/build.gradle",
  "android/app/src/main/AndroidManifest.xml",
  "android/app/src/main/java/com/baaro/app/MainActivity.java",
  "android/app/src/main/java/com/baaro/app/BaaroUpdaterPlugin.java",
  "android/app/src/main/java/com/baaro/app/BaaroCastPlugin.java",
];

const missing = required.filter(
  (file) => !fs.existsSync(path.join(root, file))
);

if (missing.length > 0) {
  console.error("Fichiers Android manquants :");

  for (const file of missing) {
    console.error(`- ${file}`);
  }

  process.exit(1);
}

const pkg = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8")
);

const requiredDeps = [
  "@capacitor/core",
  "@capacitor/android",
  "@capacitor/push-notifications",
];

for (const dep of requiredDeps) {
  if (!pkg.dependencies?.[dep] && !pkg.devDependencies?.[dep]) {
    console.error(`Dépendance manquante : ${dep}`);
    process.exit(1);
  }
}

const cap = JSON.parse(
  fs.readFileSync(
    path.join(root, "capacitor.config.json"),
    "utf8"
  )
);

if (cap.appId !== "com.baaro.app") {
  console.error(
    `Identifiant Capacitor incorrect : ${cap.appId}`
  );
  process.exit(1);
}

const bootstrap = fs.readFileSync(
  path.join(root, "src/lib/nativeBootstrap.js"),
  "utf8"
);

if (!bootstrap.includes("./pushNotifications.js")) {
  console.error(
    "nativeBootstrap.js ne référence pas pushNotifications.js."
  );
  process.exit(1);
}

if (bootstrap.includes("./nativePush.js")) {
  console.error(
    "Référence obsolète détectée : ./nativePush.js"
  );
  process.exit(1);
}

const updaterJs = fs.readFileSync(
  path.join(root, "src/lib/nativeUpdater.js"),
  "utf8"
);
const updaterJava = fs.readFileSync(
  path.join(root, "android/app/src/main/java/com/baaro/app/BaaroUpdaterPlugin.java"),
  "utf8"
);

if (
  updaterJs.includes("arrayBuffer()") ||
  updaterJs.includes("toBase64") ||
  !updaterJs.includes("BaaroUpdater.downloadApk")
) {
  console.error("L'updater APK ne doit pas charger l'APK en mémoire JavaScript.");
  process.exit(1);
}

if (
  /if\s*\(direct\.status\s*===\s*404\)\s*return\s+null/.test(updaterJs) ||
  !updaterJs.includes("apkUrl.username") ||
  !updaterJs.includes("apkUrl.search") ||
  !updaterJs.includes("essai via l'API")
) {
  console.error("Le fallback OTA ou la validation de l’URL APK est incomplet.");
  process.exit(1);
}

for (const marker of [
  "BufferedInputStream",
  "FileOutputStream",
  "digest.update(buffer, 0, count)",
  "MessageDigest.isEqual",
  "MAX_APK_BYTES",
  ".apk.part",
]) {
  if (!updaterJava.includes(marker)) {
    console.error(`Téléchargement natif en flux incomplet : ${marker} absent.`);
    process.exit(1);
  }
}

const androidManifest = fs.readFileSync(
  path.join(root, "android/app/src/main/AndroidManifest.xml"),
  "utf8"
);
if (!androidManifest.includes("android.permission.READ_MEDIA_VISUAL_USER_SELECTED")) {
  console.error("Permission Android 14+ READ_MEDIA_VISUAL_USER_SELECTED absente.");
  process.exit(1);
}

const castPlugin = fs.readFileSync(
  path.join(root, "android/app/src/main/java/com/baaro/app/BaaroCastPlugin.java"),
  "utf8"
);
if (
  !castPlugin.includes('url.startsWith("https://")') ||
  castPlugin.includes('url.startsWith("http://")') ||
  !castPlugin.includes("Adresse vidéo publique HTTPS obligatoire.")
) {
  console.error("La validation HTTPS de Chromecast est absente ou incorrecte.");
  process.exit(1);
}

const buildWorkflow = fs.readFileSync(
  path.join(root, ".github/workflows/android-build.yml"),
  "utf8"
);
const publishWorkflow = fs.readFileSync(
  path.join(root, ".github/workflows/publish.yml"),
  "utf8"
);

if (
  !buildWorkflow.includes("actions/upload-artifact@v4") ||
  !buildWorkflow.includes("name: baaro-apk") ||
  buildWorkflow.includes("softprops/action-gh-release")
) {
  console.error("Le workflow build doit archiver l’APK sans publier de Release.");
  process.exit(1);
}

if (
  !publishWorkflow.includes("workflow_dispatch") ||
  !publishWorkflow.includes("build_run_id") ||
  !publishWorkflow.includes("actions/download-artifact@v4") ||
  !publishWorkflow.includes("softprops/action-gh-release@v2")
) {
  console.error("Le workflow de publication doit publier manuellement l’artefact de build choisi.");
  process.exit(1);
}

const legacyUpdaterFiles = [
  "scripts/build-update.mjs",
  "public/updates/manifest.json",
  "backups/updater-before-fix/build-update.mjs",
  "backups/updater-before-fix/main.jsx",
  "backups/updater-before-fix/nativeUpdater.js",
];
const legacyUpdaterPresent = legacyUpdaterFiles.filter((file) =>
  fs.existsSync(path.join(root, file))
);

if (legacyUpdaterPresent.length > 0) {
  console.error("Ancien updater ZIP détecté :");
  for (const file of legacyUpdaterPresent) console.error(`- ${file}`);
  process.exit(1);
}

console.log("Contrôles de fondation Android : OK");
console.log("Updater APK natif en flux et contrôle SHA-256 : OK");
console.log("Séparation build APK / publication GitHub Release : OK");
console.log("Ancien updater ZIP supprimé : OK");
console.log("Identifiant Android : com.baaro.app");
console.log("Module push : pushNotifications.js");
console.log("Fichiers Android requis : présents");
