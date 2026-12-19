# Nice Local Developer Agent

A standalone, zero-dependency companion daemon (`http://127.0.0.1:4141`) that connects your Windows, macOS, or Linux PC to **Nice App Factory** for:

- **Local JDK 17 / Android SDK / Gradle 8.7 detection & readiness checks**
- **Local Offline & Online APK / AAB compilation** with `sha256` output checksums
- **Safe project sync, timestamped backups & restore** (confined strictly inside `WORKSPACE_DIR`)
- **Local AI inference adapters** for **Ollama** (`127.0.0.1:11434`) and **llama.cpp** (`127.0.0.1:8080`) with automatic fallback & model SHA-256 verification
- **ADB real-device testing & Emulator launching** (device info, install, launch, Logcat crash parser, screenshot capture, uninstall with explicit approval)

## Requirements (on your PC)
- Node.js 18+ (no `npm install` needed)
- JDK 17 (Temurin) in `PATH` / `JAVA_HOME`
- Android SDK (`ANDROID_HOME` or default `%LOCALAPPDATA%\Android\Sdk` on Windows)
- Gradle 8.7+ in `PATH`
- Optional: Ollama (`ollama serve`) or llama.cpp (`llama-server`)

## Run on Windows
Double-click `start-windows.bat` or run:
```bat
node local-agent\server.mjs
```

## Run on macOS / Linux
```bash
bash local-agent/start-unix.sh
```

Copy the **Auth Token** printed at startup and paste it into **Nice App Factory → Pro Engine & Agents → Local PC & ADB**. The token is kept in browser memory only and is never hardcoded or written to `localStorage`.

## Security Safeguards
- Binds strictly to `127.0.0.1` (never exposed to the public network).
- Requires Bearer token authentication on every endpoint except `GET /health`.
- Uses parameterized `execFile` / `spawn` with `shell: false` (no shell command injection).
- Restricts all project file writes and backups to `WORKSPACE_DIR` and local AI URLs to loopback hosts only.
