# Nice App Factory — Modular Architecture

Nice App Factory separates every stage of native Android app creation into independent modules so changes to one layer never create unintended side effects in another.

```text
NICE APP FACTORY
├── AI Architect (Understand → Plan → Design → Develop → Verify)
├── GUI Designer (AI Mode + Manual Mode → Live XML & ViewBinding Sync)
├── Code Studio (Kotlin / Java / XML / Gradle KTS / ProGuard)
├── Database Studio (Room / SQLite Entities, DAOs & Migrations)
├── Logic & Plugin Manager (Workflows + Media3 / CameraX / GPS / Bluetooth)
├── Project Generator (Complete Native Android Gradle Project Tree)
├── Local Android Build Engine (JDK • SDK • Gradle • AAPT2 • D8/R8 • Signer)
├── Testing & AI Repair Engine (Log Parser → Root Cause → Patch → Rollback)
└── Security & Multi-Project Manager (Permissions • Licenses • Keystore • Backup)
```

## Key Architectural Guarantees

1. **Plan-Before-Generate**: The AI Architect presents a complete structured specification (screens, components, Room tables, plugins, workflows) and only generates code once approved by the user.
2. **Real Native Source Code (Zero Fake WebView Apps)**: Projects export genuine Gradle Kotlin DSL, Android XML layouts, Jetpack libraries, and Room SQLite code.
3. **Two-Way GUI ↔ Code Sync**: Modifying a button, input, RecyclerView, card, or theme in the GUI Designer directly regenerates the corresponding XML layout and Kotlin ViewBinding reference.
4. **Targeted AI Repair with Rollback**: Errors are never hidden. The Repair Engine maps compiler logs (`Unresolved reference`, `Resource not found`, `Manifest merger failed`, `Execution failed`) to the exact source file, applies a reviewed patch, and preserves snapshot history for instant rollback.
5. **Project Isolation**: Every workspace keeps its own screens, database schema, plugins, source files, build variants, signing guidance, and repair history.
6. **Build Independence**: Online AI providers are strictly optional connectors for planning, design assistance, and repair — they are never required by the Local Android Build Engine.
