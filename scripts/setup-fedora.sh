#!/usr/bin/env bash
# Kladde – Einrichtung auf Fedora.
#   ./scripts/setup-fedora.sh            Desktop (Linux)
#   ./scripts/setup-fedora.sh --android  zusätzlich Android vorbereiten
set -euo pipefail
cd "$(dirname "$0")/.."

ANDROID=false
[[ "${1:-}" == "--android" ]] && ANDROID=true

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33m!! %s\033[0m\n' "$*"; }

say "Systempakete (sudo)"
sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file \
  libappindicator-gtk3-devel librsvg2-devel libxdo-devel \
  clang-devel   # libclang für bindgen (PowerSync-SQLite)
# Node nur nachinstallieren, wenn keins da ist (sonst Konflikt mit nodejs22 & Co.)
command -v node >/dev/null || sudo dnf install -y nodejs npm
sudo dnf group install -y c-development

say "Rust"
if ! command -v rustup >/dev/null; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
fi
# shellcheck disable=SC1091
source "$HOME/.cargo/env"
rustup update stable >/dev/null
rustc --version

say "Node $(node -v)"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
(( NODE_MAJOR >= 20 )) || warn "Node $NODE_MAJOR ist zu alt, bitte Node 20+ installieren."
npm install

say "Konfiguration (.env)"
if [[ -f .env ]]; then
  echo ".env existiert schon – bleibt unverändert."
else
  read -rp "Supabase Project URL:   " SB_URL
  read -rp "Supabase anon key:      " SB_KEY
  read -rp "PowerSync Instanz-URL:  " PS_URL
  printf 'VITE_SUPABASE_URL=%s\nVITE_SUPABASE_ANON_KEY=%s\nVITE_POWERSYNC_URL=%s\n' \
    "$SB_URL" "$SB_KEY" "$PS_URL" > .env
  echo ".env geschrieben."
fi

if $ANDROID; then
  say "Android"
  rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
  missing=()
  for v in JAVA_HOME ANDROID_HOME NDK_HOME; do [[ -n "${!v:-}" ]] || missing+=("$v"); done
  if (( ${#missing[@]} )); then
    warn "Nicht gesetzt: ${missing[*]}"
    cat <<'EOF'
   Android Studio installieren (z. B. flatpak install flathub com.google.AndroidStudio),
   dort im SDK Manager „NDK (Side by side)“ + „Android SDK Command-line Tools“ anhaken,
   dann in ~/.bashrc z. B.:
     export JAVA_HOME="$HOME/.local/share/flatpak/app/com.google.AndroidStudio/current/active/files/extra/android-studio/jbr"
     export ANDROID_HOME="$HOME/Android/Sdk"
     export NDK_HOME="$ANDROID_HOME/ndk/$(ls -1 $ANDROID_HOME/ndk | tail -1)"
   Danach dieses Skript nochmal mit --android starten.
EOF
  elif [[ ! -d src-tauri/gen/android ]]; then
    npm run tauri android init
  else
    echo "Android-Projekt existiert schon."
  fi
fi

say "Fertig"
echo "  Desktop:  npm run tauri dev"
$ANDROID && echo "  Android:  npm run tauri android dev   (Handy per USB, USB-Debugging an)"
true
