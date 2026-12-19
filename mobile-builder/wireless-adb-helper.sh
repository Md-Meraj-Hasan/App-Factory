#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

# PC-free Android 11+ Wireless Debugging self-pairing helper (runs inside Termux).
# Requires: Developer Options -> Wireless Debugging enabled on the SAME phone.

if ! command -v adb >/dev/null 2>&1; then
  echo "ERROR: adb not installed. Run: pkg install -y android-tools"
  exit 1
fi

echo "=== Android 11+ PC-Free Wireless Debugging Setup ==="
echo "1. Open Settings -> Developer Options -> Wireless Debugging -> Pair device with pairing code."
read -r -p "Enter pairing port (from 127.0.0.1:PORT): " PAIR_PORT
read -r -p "Enter 6-digit pairing code: " PAIR_CODE

if [[ ! "${PAIR_PORT}" =~ ^[0-9]{2,5}$ ]] || [[ ! "${PAIR_CODE}" =~ ^[0-9]{4,8}$ ]]; then
  echo "ERROR: Invalid port or pairing code format."
  exit 1
fi

adb pair "127.0.0.1:${PAIR_PORT}" "${PAIR_CODE}"

echo ""
echo "2. Now read the main Wireless Debugging IP & Port (above the Pair button)."
read -r -p "Enter connect port: " CONN_PORT
if [[ ! "${CONN_PORT}" =~ ^[0-9]{2,5}$ ]]; then
  echo "ERROR: Invalid connect port."
  exit 1
fi

adb connect "127.0.0.1:${CONN_PORT}"
adb devices -l
echo "Done! Your phone is now paired to itself for APK install, launch, Logcat, and crash testing without a PC."
