/**
 * Reference Android Engineering Blueprints extracted directly from 4 CI-verified
 * public repositories owned by Md-Meraj-Hasan:
 *   1. MOBILE-EXCEL      (Spreadsheet / Productivity — Native Kotlin + Pure Logic + WCAG Contrast)
 *   2. Nice-Al-Quran     (CI run 51900337417 PASS — Offline SQLite Atomic Upgrade + Audio Downloads + Compose M3)
 *   3. video-player      (CI run 51894607022 PASS — Media3 ExoPlayer + Version-Scoped MediaStore + Hybrid Capacitor)
 *   4. MYLUDO            (CI run 49265744479 PASS — Game APK + Exact Rules + Regression Tests + Adaptive Icons)
 */
export const MOBILE_EXCEL_AGENT_TRAINING = `
=== REFERENCE GOLD STANDARDS (4 CI-VERIFIED REPOS) ===
Model EVERY new APK, update, storage architecture, and screenshot/log fix on these proven Android repositories:

────────────────────────────────────────────────────────────
A. SHARED CI-GREEN GRADLE, MANIFEST & SAFETY FOUNDATION
────────────────────────────────────────────────────────────
- compileSdk 35, targetSdk 35, minSdk 23–26, Java/Kotlin JVM target 17, AndroidX enabled.
- settings.gradle(.kts): FAIL_ON_PROJECT_REPOS with google() + mavenCentral().
- gradle.properties: org.gradle.jvmargs=-Xmx3g -Dfile.encoding=UTF-8, android.useAndroidX=true, kotlin.code.style=official, org.gradle.parallel=true, org.gradle.caching=true.
- GitHub Actions workflow runs verification/unit tests (testDebugUnitTest / node --check / diagnostics) BEFORE assembleDebug and uploads the APK with if-no-files-found: error.
- AndroidManifest.xml: minimal version-scoped permissions, android:supportsRtl="true", android:windowSoftInputMode="adjustResize", explicit android:exported="true" on launcher Activity and android:exported="false" on internal services/receivers.
- For Android 14+ media foreground playback services: declare FOREGROUND_SERVICE + FOREGROUND_SERVICE_MEDIA_PLAYBACK AND set android:foregroundServiceType="mediaPlayback" on the <service>.
- Play Protect safe: ZERO REQUEST_INSTALL_PACKAGES, ZERO dynamic dex loading, ZERO Termux/Shizuku queries, ZERO ACTION_MANAGE_UNKNOWN_APP_SOURCES, ZERO broad MANAGE_EXTERNAL_STORAGE.
- Never mismatch ViewBinding IDs: XML snake_case IDs (e.g. btn_pick_file) MUST be referenced as camelCase in Kotlin/Java (binding.btnPickFile). Alternatively, Compose Material 3 or clean modular programmatic views avoid ViewBinding mismatches completely.

────────────────────────────────────────────────────────────
B. UNIFIED STORAGE SETUP MASTER PATTERN (Choose the exact right layer!)
────────────────────────────────────────────────────────────
1. App-Private Settings & Bookmarks (Small key-value / lists):
   - Use SharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) with .apply() (modeled on Nice-Al-Quran QuranBookmarkStore.kt).
   - Strictly parse and bounds-check stored strings (e.g. "surah:ayah" -> verify ranges before returning). Never trust raw preference data blindly.

2. Bundled Offline Read-Only Databases (Books, Quran, Dictionaries, Reference Datasets):
   - Ship SQLite .db inside app/src/main/assets/<feature>/<name>.sqlite (modeled on Nice-Al-Quran QuranContentRepository.kt).
   - Install to filesDir/<name>.sqlite using ATOMIC VERSIONED UPGRADE:
     a. Compare existing SQLiteDatabase.version vs expectedVersion.
     b. If mismatched/corrupt, stream asset to target.name + ".new".
     c. Open .new READONLY, verify version == expectedVersion AND run PRAGMA integrity_check == "ok".
     d. Only after passing validation, delete old target and rename .new -> target (clean up .new on any error!).
   - This lets users receive updated offline content on APK update WITHOUT uninstalling.

3. Downloaded Media / Offline Assets (Audio, Videos, Packs):
   - Save strictly to getExternalFilesDir(Environment.DIRECTORY_MUSIC / DIRECTORY_DOWNLOADS) ?: File(filesDir, "media") — NO broad storage permission needed!
   - Use DownloadManager.Request with setDestinationInExternalFilesDir, VISIBILITY_VISIBLE_NOTIFY_COMPLETED, setAllowedOverRoaming(false).
   - Persist active download IDs in SharedPreferences and query DownloadManager status (PENDING/RUNNING/PAUSED) to prevent duplicate downloads (modeled on Nice-Al-Quran QuranAudioDownloads.kt).
   - Check file.exists() && file.length() > 0L before re-downloading; play completed local files offline via real filesystem path (file://) or content URI.

4. User-Picked / Exported Files (Internal Storage & SD Card):
   - Always use Android SAF (ACTION_OPEN_DOCUMENT / ACTION_CREATE_DOCUMENT / ACTION_OPEN_DOCUMENT_TREE). Keep originals untouched on import.
   - Direct temporary upload/export intermediates strictly to app-private filesDir/<app>/temp with chunked copy, enforced size caps, atomic temp-file write + replace, and finally { temp.delete() } cleanup (modeled on MOBILE-EXCEL TEMP-STORAGE-FIX).

5. Shared Device Media Library (Music / Video Players):
   - Version-scoped runtime permissions requested ONCE at first use (modeled on video-player MediaPermissionPlugin.kt):
     * Android 13+ (SDK_INT >= 33): READ_MEDIA_AUDIO / READ_MEDIA_VIDEO.
     * Android <= 12: READ_EXTERNAL_STORAGE (maxSdkVersion="32").
     * Skip dialog when already granted; handle user revoke/denial cleanly.
   - MediaStore scanning (modeled on video-player MediaLibraryScannerPlugin.kt):
     * Use MediaStore.*.Media.getContentUri(MediaStore.VOLUME_EXTERNAL) on Android 10+.
     * Exclude private/app-managed media trees from the shared library.
     * Skip heavy provider-side ORDER BY sorting on full scans (sort folder/labels in UI).
     * Share media safely via Intent.ACTION_SEND + ClipData.newUri + FLAG_GRANT_READ_URI_PERMISSION.

────────────────────────────────────────────────────────────
C. REPO-SPECIFIC DOMAIN PATTERNS
────────────────────────────────────────────────────────────
1. MOBILE-EXCEL (Spreadsheet / Productivity / Heavy Data Tools):
   - Modular pure-logic internal Kotlin files (DataValidation.kt, ConditionalFormatting.kt, FormulaEngine.kt, NativePdfExporter.kt) — JVM JUnit 4 testable.
   - Edit-session generation token (EditSessionGuard) ignoring stale delayed showSoftInput / focus-loss / IME-dismiss callbacks; Android 13+ predictive Back handling; unregister & invalidate in onDestroy().
   - Bounded background worker pool, revision checks, main-thread-only view updates, and dependency-based incremental recalculation to prevent ANRs on mid-range phones.
   - Bounded Undo/Redo history stack (max 20 snapshots).
   - 11 curated Day Palettes + Dark Mode luminance lifter + WCAG >= 4.5:1 contrast-aware foreground colors.
   - Excel/Sheet default: 50 rows × 26 columns (A–Z), "+" add-row button, real formulas, data validation, conditional formatting, CSV/XLSX SAF import/export, native PdfDocument export.

2. Nice-Al-Quran (Offline Reading, Library, Audio Recitation):
   - Versioned bundled SQLite with PRAGMA integrity_check atomic upgrade + local HTML library assets (offline-first, zero network dependency for reading).
   - Dedicated foreground Audio Service with NotificationChannel (IMPORTANCE_LOW), Stop PendingIntent action, proper player.release() on completion/error/stop, and stopForeground(STOP_FOREGROUND_REMOVE).
   - Private SharedPreferences bookmark store with strict range validation.
   - Supports Jetpack Compose Material 3 cleanly (compose-bom + material3 + lifecycle-runtime-ktx).

3. video-player (Media3 Offline Video/Audio Player):
   - Native AndroidX Media3 ExoPlayer + MediaSessionService (NOT WebView media tags for heavy playback!).
   - Attach audio effects (equalizer/bass) directly to the real ExoPlayer audio session ID.
   - Override onTaskRemoved() to pause, clearMediaItems(), and stopSelf() so hidden media never keeps playing after swiping the app away; release MediaSession & ExoPlayer in onDestroy().
   - Explicitly manage INTERNET permission (strip/omit for strictly offline apps).

4. MYLUDO (Games & Interactive / Python-to-APK Conversions):
   - Clean responsive SVG/HTML/JS engine inside Capacitor (androidScheme: "https", SplashScreen configured) with local bundled SFX audio.
   - Preserve exact game rules, state transitions, edge-case rollbacks (e.g. safe squares, protected stacks, exact finish, consecutive-six rollback).
   - Add deterministic logic/probability regression tests + syntax checks (node --check) + source diagnostics before npx cap sync android and Gradle assembleDebug.
   - Generate crisp multi-density mipmap-{mdpi..xxxhdpi} launcher icons cleanly without conflicting anydpi XML files.

5. HONEST VALIDATION RULE
   - Clearly document in architectureNotes and knownLimitations what is verified in source vs what still requires GitHub Actions CI Gradle build and real Android device testing. Never invent fake tests or claim unrun builds passed.
=== END REFERENCE GOLD STANDARDS ===
`.trim();
