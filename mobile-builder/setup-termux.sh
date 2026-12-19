#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

# Nice App Factory — Mobile-First On-Device Android Build Setup (Termux, ARM64)
# Runs directly on your Android phone. NO Windows / PC / Desktop required.

echo "=== Nice App Factory: On-Device Android Toolchain Setup ==="

if [ ! -d "/data/data/com.termux/files/usr" ]; then
  echo "WARNING: Termux prefix not detected. Run this script inside Termux on your Android phone."
fi

ARCH="$(uname -m || echo unknown)"
echo "Detected architecture: ${ARCH}"

MEM_KB="$(awk '/MemTotal/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
MEM_GB="$((MEM_KB / 1024 / 1024))"
echo "Detected RAM: ~${MEM_GB} GB"
if [ "${MEM_GB}" -lt 4 ]; then
  echo "NOTE: Less than 4 GB RAM detected. Gradle builds and local LLMs may hit OutOfMemoryError; keep Cloud Build fallback available."
fi

echo "[1/5] Updating Termux packages..."
pkg update -y && pkg upgrade -y

echo "[2/5] Installing Node.js, OpenJDK 17, Gradle, ARM64 aapt2, and Android Tools (ADB)..."
pkg install -y nodejs-lts openjdk-17 gradle aapt2 zip unzip git android-tools || {
  echo "Some optional packages could not be installed automatically. Installing core packages..."
  pkg install -y nodejs-lts openjdk-17 gradle zip unzip
}

echo "[3/5] Preparing Nice App Factory phone workspace & Gradle cache..."
WORKSPACE="${NICE_AGENT_WORKSPACE:-$HOME/NiceAppFactoryWorkspace}"
mkdir -p "${WORKSPACE}" "${WORKSPACE}/_backups" "${WORKSPACE}/_models" "$HOME/.gradle"

if command -v aapt2 >/dev/null 2>&1; then
  AAPT2_PATH="$(command -v aapt2)"
  echo "Detected native ARM64 aapt2: ${AAPT2_PATH}"
  GRADLE_PROPS="$HOME/.gradle/gradle.properties"
  touch "${GRADLE_PROPS}"
  if ! grep -q "android.aapt2FromMavenOverride" "${GRADLE_PROPS}"; then
    echo "android.aapt2FromMavenOverride=${AAPT2_PATH}" >> "${GRADLE_PROPS}"
  fi
fi

echo "[4/5] Checking optional Android SDK directory..."
if [ -n "${ANDROID_HOME:-}" ] && [ -d "${ANDROID_HOME}" ]; then
  echo "ANDROID_HOME detected: ${ANDROID_HOME}"
elif [ -d "$HOME/android-sdk" ]; then
  export ANDROID_HOME="$HOME/android-sdk"
  echo "Using $HOME/android-sdk as ANDROID_HOME."
else
  echo "NOTE: Full Android SDK platforms/build-tools not yet installed in $HOME/android-sdk."
  echo "You can install Android cmdline-tools in Termux or use the optional GitHub Actions fallback until SDK packages finish downloading."
fi

echo "[5/5] Setup summary:"
command -v node >/dev/null 2>&1 && node -v || echo "node: MISSING"
command -v java >/dev/null 2>&1 && java -version 2>&1 | head -n 1 || echo "java: MISSING"
command -v gradle >/dev/null 2>&1 && gradle --version | grep -m1 "Gradle " || echo "gradle: MISSING"
command -v aapt2 >/dev/null 2>&1 && echo "aapt2: $(command -v aapt2)" || echo "aapt2: MISSING"
command -v adb >/dev/null 2>&1 && adb version | head -n 1 || echo "adb (wireless debugging): MISSING"

echo ""
echo "Setup finished. Start the on-device build agent with:"
echo "  bash mobile-builder/start-phone.sh"
echo "Note: For Android 11+ PC-free ADB testing, pair via Wireless Debugging:"
echo "  bash mobile-builder/wireless-adb-helper.sh"
