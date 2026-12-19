# Nice App Factory — Mobile-First On-Device Android Builder (No PC Required)

Build, sign, install, and test Android APKs directly on your Android phone. A Windows/PC machine is **never required**.

## Honest Platform Reality (Important)
Android's security sandbox prevents a plain web page or WebView from running `java`, `aapt2`, `d8`, or `gradle` directly inside browser memory. To compile APKs genuinely **offline on your phone**, use **Termux (ARM64)** right alongside Nice App Factory:

1. **Install Termux** (ARM64 build from F-Droid/GitHub) on your phone.
2. **Run one-time setup** (downloads OpenJDK 17, Gradle, native ARM64 `aapt2`, Node.js, and `android-tools`):
   ```bash
   bash mobile-builder/setup-termux.sh
   ```
3. **Start the on-device builder**:
   ```bash
   bash mobile-builder/start-phone.sh
   ```
4. Copy the printed **Auth Token** into **Nice App Factory → Pro Engine → On-Device Phone Build** and tap **Connect**.

## Storage & SD Card Access
- Uses Android **Storage Access Framework (SAF)** inside the Nice App Factory APK (`Intent.ACTION_OPEN_DOCUMENT_TREE`) with persistable permissions for internal folders and SD cards.
- Exported APKs can be installed directly via Android's native Package Installer intent (Android prompts once for "Install unknown apps" permission).

## PC-Free Real Device Testing (Wireless Debugging / Shizuku Alternative)
On **Android 11+**, you do not need a USB cable or computer to use ADB install/launch/Logcat:
```bash
bash mobile-builder/wireless-adb-helper.sh
```
Pair the phone to `127.0.0.1` once via **Developer Options → Wireless Debugging**.

## Hardware Guidance for On-Device Local AI
- **Under 4 GB RAM:** Use **Offline Rule-Based Engine** + optional Online Pro AI (avoid heavy Gradle/LLM workloads on device).
- **4–6 GB RAM:** Small quantized models (`0.5B–1.5B Q4`) via Termux `llama.cpp` / Ollama.
- **6–8 GB RAM:** Mid-size models (`1.5B–3B Q4`) + Gradle offline builds with `--no-daemon` low-RAM settings.
- **12 GB+ RAM:** Larger local coding models (`3B–7B Q4`) comfortably alongside Gradle builds.

## Optional Remote Fallback
If your phone has limited RAM, storage, or no Termux toolchain installed, **GitHub Actions Cloud Build** remains available as an optional fallback (no PC needed either).

## Verification Status
All Termux scripts and native Capacitor plugin code are implemented but **NOT YET TESTED ON A PHYSICAL ANDROID DEVICE** inside this cloud build container. Do not mark on-device compilation or Wireless Debugging as `READY` until verified on your phone.
