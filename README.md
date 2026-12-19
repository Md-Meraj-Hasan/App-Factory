# Nice App Factory

Modular **Native Android App Development Workspace** designed for building real Kotlin/Java + Android XML + Room SQLite projects — with AI App Architect, live two-way GUI Designer, Logic & Plugin Manager, AI Automatic Error Repair, Local Android Build Engine architecture, and 1-click GitHub-ready ZIP export.

## Core Architecture (Modular Design)

| Module | Responsibility |
| :--- | :--- |
| **AI Architect** | 5-stage specification workflow (`Understand → Plan → Design → Develop → Verify`). Converts natural-language ideas (Hindi or English) into complete app specs before code generation begins. |
| **GUI Designer** | Dual-mode design studio (AI Design Mode + Manual Component Builder) with Day/Night responsive phone preview and **live source-code sync** directly to Android XML layouts and ViewBinding code. |
| **Code Studio** | Native Android file explorer & code editor supporting Kotlin, Java, XML, Gradle KTS, ProGuard rules, syntax-aware line numbering, Find/Replace, formatting, and error line navigation. |
| **Database Studio** | Visual SQLite / Room schema builder generating real `@Entity`, `@Dao`, and `@Database` Kotlin source files inside the project. |
| **Logic & Plugins** | Workflow orchestration and native Android integrations (Media3, CameraX, GPS/Location, Bluetooth, Room, Notifications, Biometrics, Sensors). Toggling a plugin automatically updates Gradle dependencies and `AndroidManifest.xml`. |
| **Local Build Engine** | Reference architecture & config for on-device Android compilation (JDK 17, Gradle, Android SDK, AAPT2, D8/R8, APK Signer, ZIP Tools) with offline cache rules, RAM/CPU budgets, and Debug/Release separation. |
| **AI Repair Engine** | Diagnoses real Gradle/Kotlin/AAPT2/Manifest errors, inspects the affected source file, proposes targeted patches with diff view, and keeps Version History & Rollback intact. |
| **Security & Projects** | Multi-project isolated workspaces (persisted locally), Manifest Permission Analyzer, Dependency License Checker, hardcoded-secret scanner, backup/restore JSON, and APK signing safety rules. |

## Quick Start (Local Development)

```bash
npm install
npm run dev
```

For AI Architect, AI GUI Design, and AI Error Repair features, configure `GEMINI_API_KEY` in your server environment (`.env`):

```env
GEMINI_API_KEY=your_server_side_api_key
```

> **Note:** AI API calls run strictly on the server (`/api/ai/*`). The key is never exposed to the browser or bundled into client code. Local APK building itself never depends on an online AI provider once SDK/JDK/Gradle caches are installed.

## Exporting Your GitHub Repository ZIP

This repository includes an automated packer:

```bash
npm run pack:zip
```

It generates `public/Nice-App-Factory-GitHub-Repo.zip`, excluding `node_modules`, `dist`, `.git`, and temporary archives.

You can also export **any individual generated Native Android project** directly from the workspace UI — complete with:
- `settings.gradle.kts`, `build.gradle.kts`, `app/build.gradle.kts`
- `app/src/main/AndroidManifest.xml`
- `app/src/main/java/.../MainActivity.kt` (or `.java`)
- `app/src/main/res/layout/*.xml`, `values/strings.xml`, `values/themes.xml`
- Room Database `@Entity`, `@Dao`, `@Database` classes
- `.github/workflows/build-android-apk.yml` (automated GitHub Actions APK builder)
- `README.md` & `LOCAL_BUILD_ENGINE.md`

## GitHub Actions APK Build

Push the repository (or an exported Native Android project ZIP) to GitHub. The included workflow in `.github/workflows/build-apk.yml` automatically sets up JDK 17 + Android SDK, compiles your project, and uploads the Debug APK as a downloadable workflow artifact.

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Local Android Build Engine Guide](docs/LOCAL_BUILD_ENGINE.md)

## Security Rules

- Never commit `.jks` / `.keystore` signing keys or passwords to GitHub.
- Never hardcode API keys inside Kotlin/Java source files.
- Keep Debug and Release build configurations strictly separated.
- No generated app is installed or published without explicit user action.
