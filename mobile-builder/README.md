# Nice App Factory — Mobile Build Options (Termux is Optional!)

Termux, PC, and external terminal apps are **NOT required** to use Nice App Factory.

## Primary Workflows (Zero Termux, Zero PC)
1. **GitHub API & GitHub Actions Cloud Build (Recommended Instant Path):** Connect GitHub in Nice App Factory, sync your generated Android project to your repo, and trigger `build-generated-apk.yml` to compile Debug APK, Release APK, or AAB directly on GitHub Actions.
2. **In-App Native Android Build Engine (`Pro Engine → On-Device Phone Build`):** Use the **In-App Setup Wizard** inside the Nice App Factory Android APK to initialize app-private `filesDir/build-engine/`, configure SAF storage/SD card access, import compiler/SDK JARs with SHA-256 verification, inspect `jniLibs` (`libaapt2.so`) compliance under Android 10+ `W^X` policy, run pre-flight checks, view build logs, and install/export APKs.

> **Honest Status:** Offline on-device compilation is **NOT YET PHYSICALLY TESTED** on an Android phone inside this cloud environment. Do not treat it as ready until verified on real hardware.

## Optional Advanced Developer Integration (Termux ARM64)
The scripts in this folder (`setup-termux.sh`, `start-phone.sh`, `wireless-adb-helper.sh`) are strictly **optional** for advanced developers who want an external ARM64 Gradle/ADB/LLM terminal alongside the app:
```bash
bash mobile-builder/setup-termux.sh
bash mobile-builder/start-phone.sh
```
