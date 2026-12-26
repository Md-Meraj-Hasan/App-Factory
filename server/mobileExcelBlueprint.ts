/**
 * Reference Android Engineering Blueprint extracted from Md-Meraj-Hasan/MOBILE-EXCEL.
 * Used to train the Nice App Factory APK Agent across Create, Update, and Screenshot-Fix modes.
 */
export const MOBILE_EXCEL_AGENT_TRAINING = `
=== REFERENCE GOLD STANDARD: Md-Meraj-Hasan/MOBILE-EXCEL ===
Model EVERY new APK, update, and bug fix on these proven, CI-verified native Android engineering patterns:

1. CI-GREEN GRADLE & MANIFEST STRUCTURE
   - Java/Kotlin JVM target 17, compileSdk 35, targetSdk 35, minSdk 24–26, AndroidX enabled.
   - settings.gradle: FAIL_ON_PROJECT_REPOS with google() + mavenCentral().
   - gradle.properties: org.gradle.jvmargs=-Xmx3g -Dfile.encoding=UTF-8, android.useAndroidX=true, kotlin.code.style=official, org.gradle.parallel=true, org.gradle.caching=true.
   - AndroidManifest.xml: minimal scoped permissions, android:supportsRtl="true", android:windowSoftInputMode="adjustResize", explicit android:exported="true" on launcher Activity and android:exported="false" on internal services/receivers.
   - GitHub Actions workflow runs unit tests (testDebugUnitTest) BEFORE assembleDebug and uploads the APK with if-no-files-found: error.
   - Never rely on fragile mismatched ViewBinding IDs; every XML snake_case ID MUST match its exact camelCase binding property (or use clean modular programmatic views when generating custom Kotlin code).

2. MODULAR PURE-LOGIC KOTLIN ARCHITECTURE (SINGLE-RESPONSIBILITY)
   - Keep UI Activities focused on rendering and user events.
   - Separate pure domain rules into focused internal Kotlin files (e.g., DataValidation.kt, ConditionalFormatting.kt, FormulaEngine.kt, NativePdfExporter.kt, XlsxCodec.kt) so business logic is JVM unit-testable with JUnit 4 without needing an emulator.
   - Never write fake stubs, hardcoded sample rows for user-data apps, or empty click listeners.

3. TOUCH, KEYBOARD & PREDICTIVE BACK CRASH PREVENTION (v5 STABILITY PATTERN)
   - Always use an edit-session generation token for inline editors/inputs: ignore stale delayed showSoftInput, focus-loss, or IME-dismiss callbacks belonging to an older session.
   - Support Android 13+ predictive/system Back handling: Back commits and closes the active editor first; when idle, Back exits normally.
   - Unregister Back callbacks and invalidate pending edit tokens inside onDestroy().

4. ANR PREVENTION & INCREMENTAL REFRESH
   - Never rebuild heavy grids/lists synchronously on the main thread during rapid taps or row edits.
   - Use bounded background worker pools, revision/token checks before applying results, and main-thread-only UI updates.
   - Perform dependency-based / incremental recalculation (only recompute affected records/cells/formulas and cache measured line counts/row heights).

5. THEME, 11-PALETTE SUPPORT & WCAG CONTRAST SAFETY
   - Provide clean Light/Dark theme switching with curated accent palettes (Green, Ocean Blue, Royal Purple, Teal, Sunset Orange, Ruby Red, Rose Pink, Indigo, Earth Brown, Slate Gray, Charcoal/Black) and matching system status/nav bar appearance.
   - Lift low-luminance explicit text colors in Dark Mode so text never becomes invisible on dark surfaces.
   - Apply contrast-aware foreground colors (>= 4.5:1 WCAG contrast ratio) whenever user-defined background fills are rendered.

6. SAFE OFFLINE STORAGE, SAF & ATOMIC TEMP FILES
   - Use Android SAF (ACTION_OPEN_DOCUMENT / ACTION_CREATE_DOCUMENT) so user files stay untouched on import and export works reliably on Internal Storage and SD cards.
   - Direct runtime temporary files strictly to app-private filesDir/<app>/temp with chunked streaming copy, enforced size caps, atomic temp-file write + replace, and finally { temp.delete() } cleanup on success or failure.
   - Export documents/reports natively via Android PdfDocument (or real streaming binary codecs for XLSX/CSV/MP3) with zero CDN or runtime downloads required.

7. BOUNDED UNDO/REDO HISTORY
   - Provide a bounded undo/redo stack (e.g., max 20 snapshots) for destructive/editing workflows so users can recover edits safely without exhausting RAM.

8. SPREADSHEET / EXCEL / LEDGER / TABLE DOMAIN STANDARD
   - When the user requests an Excel, Spreadsheet, Sheet, Table, or Ledger APK:
     * Default grid starts at 50 rows × 26 columns (A–Z) with a "+" add-row button below the grid.
     * Wire real formulas (SUM, AVERAGE, IF, IFERROR, CONCAT, LEFT, RIGHT, MID, LEN, UPPER, LOWER, TRIM, PROPER, SUBSTITUTE, REPLACE, FIND, SEARCH, TEXTJOIN) with dependency-based recalculation.
     * Include Data Validation (WHOLE, DECIMAL, TEXT, LIST), Conditional Formatting (cellValue, textContains, duplicateValues, blanks), bounded Undo/Redo (20 snapshots), CSV/XLSX SAF import/export, and native PdfDocument export.
     * Separate validation, formatting, formula engine, and PDF exporter into testable internal Kotlin modules with JUnit 4 unit tests.

9. HONEST VALIDATION & SAFETY
   - Play Protect safe: ZERO REQUEST_INSTALL_PACKAGES, ZERO dynamic dex loading, ZERO Termux/Shizuku queries, ZERO ACTION_MANAGE_UNKNOWN_APP_SOURCES.
   - Clearly document in knownLimitations / architectureNotes what is verified in source vs what still requires GitHub Actions Gradle build and real Android device testing. Never claim unrun builds/tests passed.
=== END MOBILE-EXCEL REFERENCE ===
`.trim();
