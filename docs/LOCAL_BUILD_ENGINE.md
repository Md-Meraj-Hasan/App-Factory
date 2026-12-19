# Local Android Build Engine Guide

Nice App Factory is designed so that APK compilation can run directly on an Android device once the required toolchain is downloaded and cached offline, or via GitHub Actions CI when building larger projects.

## Toolchain Components

| Component | Responsibility |
| :--- | :--- |
| **JDK 17** | Java and Kotlin bytecode compilation |
| **Gradle 8.7** | Build graph orchestration, tasks, and dependency resolution |
| **Android SDK (API 35)** | Android platform JARs, build-tools, and APIs |
| **AAPT2** | XML resource compilation and linking (`R.java` / `R.class`) |
| **D8 / R8** | DEX conversion, shrinking, and optimization |
| **apksigner** | APK v2/v3 signing (Debug and user-controlled Release keys) |
| **zipalign / ZIP Tools** | Byte alignment and final APK packaging |

## 8-Step Build Pipeline

1. Prepare generated Kotlin/Java, XML, and Manifest source files.
2. Assemble Gradle KTS project files and version catalog.
3. Verify offline dependency cache and resource references.
4. Compile Java/Kotlin sources with JDK 17 + `kotlinc`.
5. Compile Android resources with AAPT2 and convert bytecode to DEX via D8/R8.
6. Package and sign the APK using Debug or user-controlled Release keystore.
7. Run APK installability and manifest/permission verification.
8. Save the final APK to the user-selected folder.

## Hardware Realities & Offline Rules

- **First-Time Setup**: Downloading JDK, Android SDK platform, build-tools, and Gradle caches requires internet connectivity and adequate free storage (typically 1.8 GB – 3.5 GB depending on selected APIs/NDK).
- **Offline Builds**: Once cached locally, Gradle runs with `--offline` and requires no internet connection.
- **RAM / CPU Management**: Low-RAM phones should restrict Gradle daemon memory (`-Xmx1024m`), disable parallel workers for small devices, and run builds in a foreground service with cancel/resume logs.
- **AI Runtime Separation**: Running a large local LLM on-device requires separate memory and runtime support beyond the build engine. Optional cloud AI connectors remain completely decoupled from APK compilation.
