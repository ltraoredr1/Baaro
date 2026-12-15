#!/data/data/com.termux/files/usr/bin/bash
set -e
REPO="${1:-https://github.com/ltraoredr1/Baaro.git}"
PATCH="${2:-Baaro-decroche-a130b13.patch}"
DIR="${3:-Baaro}"
[ -f "$PATCH" ] || { echo "Patch introuvable: $PATCH" >&2; exit 1; }
if [ -d "$DIR/.git" ]; then
  cd "$DIR"
  git fetch origin
  git checkout main
  git pull --ff-only origin main
else
  git clone "$REPO" "$DIR"
  cd "$DIR"
  git checkout main
fi
git apply --check "../$PATCH" 2>/dev/null || git apply --check "$PATCH"
git apply "../$PATCH" 2>/dev/null || git apply "$PATCH"
git add android/app/src/main/java/com/baaaro/app/IncomingCallActivity.java src/features/messaging/components/ChatCallModal.jsx
git commit -m "fix: fiabiliser le bouton de decroche des appels" || true
git push origin main
