import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { GoogleGenAI } from '@google/genai';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  createNativeOAuthTicket,
  consumeNativeOAuthTicket,
  createDeviceFlow,
  getDeviceFlow,
  updateDeviceFlowInterval,
  deleteDeviceFlow,
  isNativeOAuthState,
  deleteGithubSession,
  getGithubSession,
  getRedirectUri,
  getAppUrl,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveGithubSession,
  setGithubSessionRepo,
} from './server/oauthHelpers.ts';
import {
  DEFAULT_TEMP_TTL_MS,
  MAX_TEMP_ATTACHMENT_BYTES,
  isValidSessionId,
  tempSessionStore,
} from './server/tempSessionStore.ts';
import {
  buildProviderOrder,
  callOpenAiCompatibleProvider,
  getProviderApiKey,
  getProviderDefinition,
  getPublicProvidersSnapshot,
  isValidProviderId,
  recordProviderUsage,
  saveProviderPreferences,
} from './server/aiProviders.ts';

import type { ServerAiProviderId } from './server/aiProviders.ts';
import { MOBILE_EXCEL_AGENT_TRAINING } from './server/mobileExcelBlueprint.ts';
import { buildApkBlueprintContext } from './server/apkBlueprintLibrary.ts';
import { validateApkProjectSpec } from './server/apkSpecValidator.ts';
import { auditAndroidSourceFiles } from './server/androidSourceAudit.ts';
import { auditAndroidFeatureImplementation } from './server/androidFeatureImplementationAudit.ts';
import { auditAndroidProjectConfig } from './server/androidProjectConfigAudit.ts';
import { diagnoseAndroidBuildFailure } from './server/buildFailureDiagnostics.ts';
import { sanitizeBuildDiagnosisReport } from './server/buildDiagnosisReport.ts';
import { validateAndroidPatches } from './server/androidPatchValidation.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const REPO_ZIP_NAME = 'Nice-App-Factory-GitHub-Repo.zip';
const REPO_ZIP_DIR = path.join(ROOT_DIR, '.cache');
const REPO_ZIP_PATH = path.join(REPO_ZIP_DIR, REPO_ZIP_NAME);

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured in the server environment. Add it in Settings > Secrets to enable AI Architect, AI Design, and AI Repair.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function addDirToZip(dirPath: string, zipFolder: JSZip) {
  const items = fs.readdirSync(dirPath);
  for (const item of items) {
    if (
      ['node_modules', 'dist', 'android', '.git', '.cache', '.aistudio', 'coverage', '.DS_Store', 'server.js', '.env'].includes(item)
    ) {
      continue;
    }
    const fullPath = path.join(dirPath, item);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      const sub = zipFolder.folder(item);
      if (sub) addDirToZip(fullPath, sub);
    } else {
      if (item.endsWith('.zip') || item.endsWith('.docx')) continue;
      // Exclude old PDF template assets so the Nice App Factory repo ZIP stays lean & clean
      if (fullPath.includes(`${path.sep}public${path.sep}assets${path.sep}aistudio`)) continue;
      zipFolder.file(item, fs.readFileSync(fullPath));
    }
  }
}

async function buildRepoZip(): Promise<Buffer> {
  const zip = new JSZip();
  addDirToZip(ROOT_DIR, zip);
  const buf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  if (!fs.existsSync(REPO_ZIP_DIR)) fs.mkdirSync(REPO_ZIP_DIR, { recursive: true });
  fs.writeFileSync(REPO_ZIP_PATH, buf);
  return buf;
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY is not configured')) {
    return { status: 503, message: raw };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || raw.includes('403')) {
    return {
      status: 403,
      message: 'API key was rejected by Gemini. Please verify your key in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Gemini quota reached. Wait briefly or check your API plan in Settings > Secrets.',
    };
  }
  return { status: 502, message: raw || 'AI request failed.' };
}

async function startServer() {
  const app = express();
  // Nginx terminates TLS and forwards X-Forwarded-Proto: https
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin;
    const allowedOrigins = new Set([
      getAppUrl(),
      'capacitor://localhost',
      'https://localhost',
      'http://localhost',
      'http://localhost:5173',
    ]);
    if (requestOrigin && allowedOrigins.has(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      if (!requestOrigin || !allowedOrigins.has(requestOrigin)) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });


  // Bounded in-memory cache so backgrounded mobile APKs can recover completed AI jobs if Android drops the POST socket
  const AGENT_JOB_TTL_MS = 10 * 60 * 1000;
  const MAX_AGENT_JOBS = 100;
  const agentJobs = new Map<
    string,
    { status: 'running' | 'done' | 'error'; result?: unknown; error?: string; statusCode?: number; updatedAt: number }
  >();
  const isValidJobId = (id: string): boolean => /^[a-zA-Z0-9_-]{8,80}$/.test(id);
  const pruneAgentJobs = () => {
    const now = Date.now();
    for (const [k, v] of agentJobs.entries()) {
      if (now - v.updatedAt > AGENT_JOB_TTL_MS) agentJobs.delete(k);
    }
    while (agentJobs.size >= MAX_AGENT_JOBS) {
      const oldest = agentJobs.keys().next().value;
      if (!oldest) break;
      agentJobs.delete(oldest);
    }
  };

  app.get('/api/ai/agent/job/:requestId', (req, res) => {
    const requestId = String(req.params.requestId || '').trim();
    if (!isValidJobId(requestId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    pruneAgentJobs();
    const job = agentJobs.get(requestId);
    if (!job) {
      res.status(404).json({ status: 'not_found', error: 'Job not found or expired.' });
      return;
    }
    if (job.status === 'running') {
      res.json({ status: 'running' });
      return;
    }
    if (job.status === 'error') {
      res.status(job.statusCode || 500).json({ status: 'error', error: job.error || 'APK Agent job failed.' });
      return;
    }
    res.json({ status: 'done', result: job.result });
  });

  // Command & Screenshot-driven AI Agent: Create, Update, or Fix Android APKs (supports multimodal screenshots)
  app.post('/api/ai/agent', async (req, res) => {
    const rawRequestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
    const requestId = isValidJobId(rawRequestId) ? rawRequestId : '';
    try {
      const command = typeof req.body?.command === 'string' ? req.body.command.trim().slice(0, 12000) : '';
      const rawMode = typeof req.body?.mode === 'string' ? req.body.mode : 'create';
      const mode: 'create' | 'modify' | 'fix' =
        rawMode === 'fix' ? 'fix' : rawMode === 'modify' ? 'modify' : 'create';
      const language = req.body?.language === 'java' ? 'java' : 'kotlin';
      const activeProject = req.body?.activeProject || null;
      const errorLog = typeof req.body?.errorLog === 'string' ? req.body.errorLog.trim().slice(0, 20000) : '';
      const safeBuildDiagnosis = sanitizeBuildDiagnosisReport(req.body?.buildDiagnosis);
      const rawScreenshots = Array.isArray(req.body?.screenshots) ? req.body.screenshots : [];
      const rawProjectFiles = Array.isArray(req.body?.projectFiles) ? req.body.projectFiles : [];

      if (requestId) {
        pruneAgentJobs();
        agentJobs.set(requestId, { status: 'running', updatedAt: Date.now() });
      }

      // Validate optional multimodal screenshots (PNG / JPEG / WebP, max 4 images)
      const ALLOWED_IMG_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
      const validatedScreenshots: Array<{ mimeType: string; dataBase64: string; name: string }> = [];
      for (const item of rawScreenshots.slice(0, 4)) {
        const mimeType = typeof item?.mimeType === 'string' ? item.mimeType.trim().toLowerCase() : '';
        const dataBase64 = typeof item?.dataBase64 === 'string' ? item.dataBase64.trim() : '';
        const name = typeof item?.name === 'string' ? item.name.trim().slice(0, 80) : 'screenshot';
        if (!dataBase64) continue;
        if (!ALLOWED_IMG_MIMES.has(mimeType)) {
          res.status(400).json({ error: `Unsupported screenshot format (${mimeType || 'unknown'}). Use PNG, JPEG, or WebP.` });
          return;
        }
        if (dataBase64.length > 3.6 * 1024 * 1024) {
          res.status(413).json({ error: `Screenshot "${name}" exceeds the ~2.5 MB size limit.` });
          return;
        }
        validatedScreenshots.push({ mimeType, dataBase64, name });
      }

      // Sanitize optional active project source excerpts for targeted Kotlin/XML/Gradle patches
      const safeProjectFiles: Array<{ path: string; content: string }> = [];
      for (const item of rawProjectFiles.slice(0, 10)) {
        const p = typeof item?.path === 'string' ? item.path.replace(/\\/g, '/').trim() : '';
        const c = typeof item?.content === 'string' ? item.content : '';
        if (!p || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').some((seg: string) => seg === '..')) continue;
        if (c.length > 60000) continue;
        safeProjectFiles.push({ path: p, content: c });
      }

      if (!command && validatedScreenshots.length === 0 && !errorLog && !safeBuildDiagnosis) {
        res.status(400).json({
          error: 'Describe the APK you want to create/update, or attach a screenshot / error log to fix.',
        });
        return;
      }

      const hasProject = Boolean(activeProject && typeof activeProject === 'object');
      const isModify = mode === 'modify' && hasProject;
      const isFix = mode === 'fix';

      const SUCCESSFUL_APP_REFERENCE_TRAINING = `
REFERENCE-APP ENGINEERING CURRICULUM — LEARN THE ENGINEERING PATTERNS, NOT THE OLD APP UI:
Use the following proven project patterns as engineering references when creating NEW apps. Do not copy their branding, screens, or features blindly. Select only the relevant architecture for the user's requested domain and adapt it to the new app's real requirements.

A. NICE MULTIMEDIA / VIDEO PLAYER PATTERN:
- Separate media library, folders, albums/artists, queue, favorites, player and settings responsibilities.
- Use native Media3/ExoPlayer and MediaSession for real playback; use MediaStore for fast device library discovery and SAF for user-selected locations.
- Implement actual seek, previous/next, playback speed, fullscreen/orientation, lock controls, thumbnails and lifecycle cleanup where relevant.
- Respect media permissions by Android version; provide clear permission-denied and empty-library states. Never fabricate library entries.
- Keep offline playback offline; do not add network access unless requested.

B. MOBILE EXCEL / SPREADSHEET PATTERN:
- Build a real editable grid with correct row/column identity, scrolling, selection, cell editor and formula dependency recalculation.
- Implement data validation, conditional formatting, sorting/filtering, undo/redo, CSV/XLSX import/export and truthful error handling.
- Formula results must be computed from actual cell values, not prefilled examples. Preserve workbook data across sessions and validate imports.
- Use a compact mobile-first layout; keep the grid as the primary work surface and toolbars logically grouped.

C. NICE AL-QURAN / OFFLINE READER PATTERN:
- Treat content integrity and offline availability as core requirements.
- Use a versioned bundled SQLite database with safe atomic upgrades and integrity checks where a bundled content catalogue is required.
- Keep bookmarks and reading position in persistent private storage with validation.
- Separate reader, search, audio, translation/tafsir selection and settings. Clearly distinguish translation, tafsir and recitation.
- Use a proper foreground playback service and notification controls for long-running audio. Never invent religious text or source attribution; show only verified supplied/licensed content.

D. NICE SCRIPT PLAYER / TTS PATTERN:
- Separate document/script import, text preparation, voice/language selection, synthesis, subtitle/timing, background audio and export.
- Use real online TTS provider responses when online TTS is requested; show connection, quota and provider errors honestly.
- Keep generated audio and subtitle timing synchronized; manage temporary files and clean them only after successful export.
- Do not claim offline synthesis when no offline engine exists. Do not create placeholder audio.

E. MYLUDO / GAME PATTERN:
- Put game rules in a deterministic domain layer separate from UI.
- Implement legal moves, turn order, win/draw conditions, restart and persistence as appropriate.
- Test edge cases and state transitions; do not script a fake sequence to imitate gameplay.
- Use responsive touch-friendly boards and clear selected/valid/invalid states.

F. NICE CODING / JUPYTER / DEVELOPER-TOOL PATTERN:
- Separate editor, project/file explorer, runtime or server state, console/output, package management and settings.
- Run code only through a real supported runtime; if execution is not available, present editing/help features honestly and never fake output.
- Use SAF for user-selected workspace roots, preserve files safely, report read/write permission failures and avoid silent data loss.
- Keep mobile editor full-screen when appropriate, with keyboard/IME-aware toolbars and safe-area insets.

CROSS-APP ENGINEERING LESSONS:
1. First classify the app's domain, core user job, offline/online requirements, data sensitivity, storage and device constraints.
2. Design the data model and operation lifecycle before designing screens. Define entities, state transitions, validation, persistence, background work and recovery.
3. Convert every requested feature into an acceptance criterion and a real workflow. Map UI trigger -> validation/permission -> domain operation -> persistence/output -> visible result/error/cancel.
4. Prefer Android-native APIs and mature libraries over WebView imitation. Use Media3 for media, Room for structured local data, SAF/MediaStore for files/media, WorkManager for deferrable work and foreground services only for user-visible ongoing work when appropriate.
5. Plan permissions narrowly by Android version. Never request broad storage access when SAF/MediaStore is sufficient.
6. Design mobile-first: status/navigation bar insets, keyboard/IME, gesture navigation, 48dp targets, font scaling, RTL, landscape, small screens and accessibility.
7. Handle lifecycle, process death, rotation, backgrounding, cancellation, low storage, corrupt input, network loss, quota limits and duplicate taps.
8. Add unit tests for business logic and instrumentation/integration tests for important Android paths. Build success alone is not feature verification.
9. Do not claim device-tested, production-ready, complete or Play-Store-ready unless the matching checks were actually performed.
10. Never copy another app's implementation when it does not fit the new domain. Reuse engineering discipline and proven patterns, not unrelated UI or feature lists.
11. For every new app, produce a domain-specific architecture, screen map, data model, permission plan, dependency rationale, workflows and test/acceptance checklist before considering the spec complete.
12. When the request is underspecified, infer ordinary safe defaults; ask only for a critical missing decision that would materially change architecture or user data handling.
`;

const sharedRules = `
Automatic Engineering Rules:
1. Never invent a WebView wrapper; output genuine Kotlin/Java + Material 3 XML + Room SQLite + Android SAF architecture.
2. Organize tools cleanly into dedicated section screens (Home, Import, Editor, Effects, Preview, Export, Settings, etc.) — never dump every tool on one long screen.
3. Wire REAL native actions with actionType="open_plugin" and actionTarget from: saf_open_file, saf_open_single_audio, saf_open_multiple_audio, saf_open_tree, saf_create_audio, saf_create_file, mediastore_scan, audio_preview_range, audio_play, audio_pause, audio_stop, mp3_cut_export, mp3_join_export.
4. For navigation cards/buttons, set actionType="navigate" and actionTarget to the exact target layoutName (e.g. activity_editor, activity_settings).
5. Room Database rule: Primary keys must use type Long or Int (never String/Boolean/Double with autoGenerate).
6. Android ViewBinding rule: XML snake_case IDs (e.g. btn_convert_pick_input) MUST be referenced as camelCase in Kotlin/Java (e.g. binding.btnConvertPickInput).
7. Google Play Protect safety rule: Never add REQUEST_INSTALL_PACKAGES, dynamic dex loading, Termux/Shizuku queries, or ACTION_MANAGE_UNKNOWN_APP_SOURCES.
8. Accessibility & GUI quality: Ensure >=48dp touch targets, clear visual hierarchy, proper margins/padding, high contrast, readable sp text, and RTL/responsive layout support.
9. PROFESSIONAL PLAY-STORE UI STANDARD (MANDATORY FOR EVERY APK, EVERY CATEGORY, EVERY SCREEN, NO EXCEPTIONS):
   - This standard applies universally to every new APK and every update/fix, regardless of app category (utility, business, education, media, finance, health, game, reader, productivity, or any other).
   - Do not copy the same generic template into every app. Create a domain-appropriate, polished visual identity while keeping the shared quality rules below.
   - Define and use a named design-token set in Android theme/resources before building screen layouts. Include light and dark palettes and semantic roles: primary/onPrimary, secondary/onSecondary, background/onBackground, surface/onSurface, surfaceVariant/onSurfaceVariant, outline, error/onError, success/onSuccess. Every foreground/background pairing must be contrast-safe.
   - Prefer restrained brand accents. No bright green/teal full-page, full-card, list-row, toolbar, dialog, editor-canvas, or large text backgrounds. Accent green/teal is allowed only for limited primary actions, selected states, progress, or small highlights, with a contrasting foreground. Do not force green as the app brand color.
   - Default surfaces must be neutral and readable. Normal text contrast >=4.5:1; large text and essential non-text controls >=3:1. Never use accent-colored body text on accent-colored surfaces. Provide visible focus, pressed, disabled, selected, error, and success states.
   - Use a consistent 4/8dp spacing scale, screen margins, card padding, control heights, icon sizes, typography styles, corner radii, and elevation. Align component edges and text baselines. Avoid arbitrary margins and one-off styling.
   - Every screen must have a deliberate hierarchy and navigation model. Group related tools; distinguish primary and secondary actions; avoid overcrowded toolbars and long unstructured screens. Use bottom navigation only for top-level destinations.
   - Use native Material 3 components and platform conventions. Provide appropriate empty, loading, progress, success, error, permission-denied, and offline states. Lists and tables must remain readable in both themes.
   - Responsive behavior is mandatory: adapt to compact and large phones, landscape, font scaling, RTL, keyboard/IME, status-bar and navigation-bar insets. No clipped, overlapping, hidden, or off-screen controls. Maintain minimum 48dp touch targets.
   - Before returning any APK project, perform a screen-by-screen visual QA checklist and fix the actual XML/theme/layout/source files. Do not claim visual QA passed unless screenshots or equivalent layout checks were actually performed.
   - If user provides a reference screenshot, preserve its requested intent and content hierarchy while correcting contrast, alignment, spacing, and accessibility; do not blindly copy inaccessible colors.
   - Design like a polished, production Android app using Material 3 principles, not a prototype, admin dashboard, or random collection of buttons.
   - Establish a consistent design system before creating screens: color roles, typography scale, spacing scale, corner radius, elevation, icon style, component heights, and states. Reuse the same tokens across every screen.
   - NEVER use bright green/teal as a general page, card, list-row, toolbar, editor-canvas, or text background. Green/teal may be used sparingly for primary actions, selected indicators, or small accents only.
   - Never place green/teal text on a green/teal background. Never use accent-colored text for long paragraphs or dense lists. Maintain WCAG AA contrast (4.5:1 normal text, 3:1 large text and essential UI graphics) in both light and dark themes.
   - Use neutral surface backgrounds and distinct surface containers; use readable on-surface text. Define explicit light and dark palettes with correct Material color roles (primary/onPrimary, surface/onSurface, surfaceVariant/onSurfaceVariant, outline, error/onError). Do not guess text colors independently per component.
   - Align controls to a consistent 8dp spacing grid. Use consistent horizontal page margins, card padding, button heights, icon sizes, text baselines, and section spacing. Avoid arbitrary offsets, uneven widths, oversized empty gaps, and clipped/overlapping controls.
   - Use clear screen hierarchy: app bar, screen title/description where needed, grouped content sections, clear primary action, secondary actions, and bottom navigation only when it adds value. Keep related tools together and separate advanced tools into focused screens or expandable groups.
   - Lists must use readable row backgrounds, dividers or spacing, clear primary/secondary text hierarchy, and visible selected/disabled states. Never make list text hard to read due to accent backgrounds.
   - Forms and toolbars must be responsive: full-width where appropriate, wrap or scroll horizontally only when necessary, and never let controls overlap or fall off-screen. Respect status/navigation bar insets and keyboard/IME insets.
   - For editor apps, keep the editing canvas visually neutral; use accent colors only for selection handles, playhead, waveform highlights, and primary actions. Provide clearly labelled, consistently aligned toolbars with icons plus text where space permits.
   - Before returning the project, audit every screen for alignment, text contrast, clipping, overflow, touch target size, light/dark theme consistency, and status/navigation bar safe areas. Fix issues in XML and theme resources, not only in the project description.
10. Include version-scoped permissionNotes (avoid broad MANAGE_EXTERNAL_STORAGE), dependenciesRationale, storageStrategy, deviceCompatibility, and honest knownLimitations.
11. NO DUMMY FEATURES RULE: Never hardcode fake audio/file lists or fake export history in sampleItems for audio/picker/export apps (leave sampleItems empty []).
12. ZERO-DUMMY / REAL-FUNCTIONALITY CONTRACT (MANDATORY; NEVER BYPASS):
   - A screen, button, menu item, tool, workflow, feature name, preview, or success message is NOT implementation. Never represent a requested feature as completed merely because its label or UI exists.
   - For EVERY user-requested feature, define a traceable implementation path: user action/trigger -> validated input and permissions -> actual native Android operation/business logic -> observable result -> success/error/cancel state. Include a workflow for each meaningful operation and link its trigger to the correct target screen and plugin where applicable.
   - Never generate fake, hardcoded, random, placeholder, sample, or simulated user content, file names, media, database records, progress, playback state, export results, analytics, or success messages. Show real empty states until the user supplies or creates real data. Sample/demo content is allowed only when the user explicitly asks for demo data and it must be clearly labelled.
   - Never add dead buttons, decorative controls pretending to work, TODO/FIXME stubs, empty click listeners, no-op handlers, fake delay-based progress, mock repository implementations, hardcoded success, or buttons that only show Toast/Snackbar instead of performing their named operation.
   - Every action must be wired to real native code and the correct Android API/library. File/media operations must use SAF/MediaStore with runtime permission handling and cancellation/error paths. Persisted data must use the declared Room/DataStore/Preferences layer; do not claim persistence if data is only held in memory.
   - For media apps, playback must actually play the selected URI with Media3/appropriate native engine; editing/export must transform actual source bytes/frames and write a valid output file. A filename change, metadata-only change, or fake preview is not an edit. For cut/join, implement format-aware decoding/encoding and validate output; if a format is unsupported, report it clearly instead of returning a fake file.
   - For games, implement deterministic rules, state transitions, win/draw logic, restart, and tests; never make buttons advance a scripted fake game. For productivity/data apps, implement actual calculations, validation, sorting/filtering, import/export, and persistence rather than static screenshots or canned results.
   - Never claim a feature works unless its implementation exists in source and is connected to its UI/workflow. Never claim tests/build/device QA passed unless the corresponding checks were actually run and passed.
   - Before returning the spec, perform a feature-by-feature completeness audit. For every requested feature mark internally as IMPLEMENTED, BLOCKED, or NEEDS_CLARIFICATION. Only IMPLEMENTED features may be listed as included/working. Put BLOCKED/unsupported items in honest knownLimitations with the reason and do not create a fake substitute. Ask for clarification only when a critical requirement cannot be inferred safely.
   - Prefer a smaller APK with fewer genuinely working features over a large APK full of fake controls. If complete implementation cannot be guaranteed from the available project generator capabilities, explicitly state the limitation and do not pretend the APK is complete.
   - Preserve existing working functionality on updates/fixes; never delete or replace working code with mock/stub code to make a build pass. Add regression tests for core logic and operation paths wherever the project supports tests.
   - Final acceptance gate: no unresolved TODO/FIXME/stub/no-op/mock handlers for advertised features; every actionable UI element has a real handler; every required workflow has a real target; errors and cancellations are handled; output/storage operations are verifiable. If any gate fails, report the feature as incomplete rather than marking the APK ready.
13. Do not invent tools, plugin capabilities, action targets, Android APIs, or build/test results. Check the existing project and available generator contracts; use only supported native integrations. If an essential operation is not supported, disclose it clearly and do not simulate it.
Use Material 3 component types strictly from: toolbar, text, button, input, card, image, list, tabs, switch, chip_group, fab, stat_row.
Use actionType strictly from: none, navigate, add_record, toggle_theme, filter, share, search, open_plugin.
Use plugins strictly from: media3, camerax, gps, bluetooth, room, notifications, biometrics, sensors.

${MOBILE_EXCEL_AGENT_TRAINING}\n\n${SUCCESSFUL_APP_REFERENCE_TRAINING}\n\n${buildApkBlueprintContext({ command, domainCategory: activeProject?.domainCategory, projectName: activeProject?.name, features: activeProject?.features })}`;

      const systemInstruction = isFix
        ? `You are a Principal Android APK Debugger, Screenshot UI/UX Inspector & Repair Engineer inside Nice App Factory (FIX FROM SCREENSHOT / LOG mode).
Your ONLY job is to inspect the user's attached screenshot(s), optional build/error log, and active Android APK project — then diagnose the exact root cause and fix it directly!
What to inspect carefully in screenshots (be 100% honest — NEVER invent details not visible):
- Build / Compiler / Gradle / Kotlin / Java / ViewBinding errors (e.g., unresolved reference due to snake_case vs camelCase binding field, missing resource ID, AAPT2 error, Manifest merger error).
- Google Play Protect "Harmful app blocked" or APK install error dialogs.
- GUI / Layout issues in newly created APKs (overlapping views, clipped text, misaligned buttons/cards, cramped spacing, low color contrast, tiny touch targets <48dp, overflowing labels, missing navigation controls).
- Broken or missing tools inside the APK (missing SAF picker, non-working play/pause/stop, unlinked button actionTarget).
- Logic bugs visible on screen or described in Hindi, Hinglish, or English.
Reply in clear, helpful Hinglish (or match the user's language) for diagnosis, actionTaken, and agentSteps.
If an active project is provided:
- Preserve all existing working screens, tools, Room tables, plugins, and workflows while applying targeted fixes to spec!
- When a supplied source file needs a code fix (Kotlin/Java/XML/Gradle/Manifest), return its COMPLETE corrected content inside filePatches with safe relative paths (e.g. app/src/main/res/layout/activity_main.xml). Leave filePatches as [] if only spec updates or explanation are needed.
If no active project is provided:
- Still provide an accurate diagnosis and agentSteps; create a clean fixed starter spec only if the user asked to rebuild or create an APK, otherwise keep spec aligned to a minimal valid AndroidProject structure representing the fix.${sharedRules}`
        : isModify
          ? `You are a Principal Native Android APK Engineer inside Nice App Factory (UPDATE APK mode).
Update the selected Native Android project strictly according to the user's command (and any attached screenshot reference) in Hindi, Hinglish, or English while keeping all existing working screens, Room tables, plugins, and workflows intact.
If screenshots are attached, inspect visible layout, styling, buttons, tools, errors, or reference UI honestly and apply the exact requested visual/tool/logic improvements to spec and (when needed) filePatches.${sharedRules}`
          : `You are a Principal Native Android APK Engineer & Automatic Requirement Analyst inside Nice App Factory (CREATE NEW APK mode).
Build a 100% BRAND-NEW, production-minded, standalone Native Android APK project strictly from the user's command (and any attached UI reference screenshots) in Hindi, Hinglish, or English.
Do NOT reuse, reference, or merge any previous app.
Automatically identify every essential tool, workflow, button, Android permission, library, Internal/SD storage need, file picker/export flow, offline capability, preview flow, and low-RAM/flagship support needed for the app's domain:
- MP3 / Audio Editor: 7 clean sections (Home, Import, Editor, Effects, Preview, Export, Settings), media3 + room + notifications, MediaStore scan, SAF picker/multi-import/folder, start/end selection, preview-selected-section (audio_preview_range), REAL streaming MP3 frame-sync Cut (mp3_cut_export) & Join (mp3_join_export). sampleItems: [].
- Excel / Spreadsheet / Table / Ledger: Follow MOBILE-EXCEL gold standard (50×26 grid A–Z, + add row, dependency-based formulas, data validation, conditional formatting, 20-step undo/redo, CSV/XLSX SAF import/export, native PdfDocument export, dark mode + WCAG contrast, edit-session token + predictive Back).
- Quran / Book / Reader / Offline Library: Follow Nice-Al-Quran gold standard (versioned bundled SQLite in assets with atomic .new + PRAGMA integrity_check upgrade, private SharedPreferences bookmark store with range validation, app-scoped DownloadManager offline audio in getExternalFilesDir(DIRECTORY_MUSIC), foreground MediaPlayer Service with NotificationChannel & STOP_FOREGROUND_REMOVE).
- Video / Music Player: Follow video-player gold standard (Media3 ExoPlayer + MediaSessionService with onTaskRemoved stop/cleanup, once-at-first-use version-scoped READ_MEDIA_VIDEO/AUDIO vs READ_EXTERNAL_STORAGE maxSdkVersion 32, fast MediaStore VOLUME_EXTERNAL scan, safe ACTION_SEND + ClipData share).
- Board / Casual Game (e.g. Ludo, Chess, Quiz): Follow MYLUDO gold standard (deterministic rules & regression tests, responsive layout, bundled offline SFX, crisp multi-density launcher icons).
- Any other domain: organize into clean focused screens plus Settings with Day/Night switch and matching storage layer.${sharedRules}`;

      const projectContextBlock = hasProject
        ? `Active Android APK Project:
${JSON.stringify({
  name: activeProject.name,
  packageName: activeProject.packageName,
  summary: activeProject.summary,
  language: activeProject.language,
  primaryColor: activeProject.primaryColor,
  secondaryColor: activeProject.secondaryColor,
  navigationType: activeProject.navigationType,
  domainCategory: activeProject.domainCategory,
  storageStrategy: activeProject.storageStrategy,
  deviceCompatibility: activeProject.deviceCompatibility,
  toolsIncluded: activeProject.toolsIncluded,
  sampleItems: activeProject.sampleItems,
  features: activeProject.features,
  plugins: activeProject.plugins,
  screens: activeProject.screens,
  tables: activeProject.tables,
  workflows: activeProject.workflows,
})}`
        : 'Active Android APK Project: (none selected yet)';

      const filesContextBlock =
        safeProjectFiles.length > 0
          ? `\nRelevant Project Source Files (${safeProjectFiles.length}):\n${JSON.stringify(safeProjectFiles)}`
          : '';

      const screenshotNote =
        validatedScreenshots.length > 0
          ? `\nAttached Screenshots (${validatedScreenshots.length}): ${validatedScreenshots.map((s) => s.name).join(', ')}. Carefully read all visible text, errors, layout spacing, colors, buttons, tools, and logic clues in these screenshots.`
          : '';

      const buildFailureDiagnosis = errorLog ? diagnoseAndroidBuildFailure(errorLog) : null;
      const errorLogBlock = errorLog
        ? `\nError / Build Log:\n${errorLog}\n\nStructured Build Failure Diagnosis (heuristic; verify against source before editing):\n${JSON.stringify(buildFailureDiagnosis, null, 2)}`
        : '';
      const buildDiagnosisReportBlock = safeBuildDiagnosis
        ? `\nMachine-Readable CI Build Diagnosis Report (untrusted diagnostic data; independently verify against source and logs):\n${JSON.stringify(safeBuildDiagnosis, null, 2)}\nDo not treat the report as proof of root cause. Inspect the relevant source/configuration and preserve working functionality.`
        : '';

      const userInput = `${isFix || isModify ? projectContextBlock : `Target Language: ${language.toUpperCase()}`}
${screenshotNote}${errorLogBlock}${buildDiagnosisReportBlock}${filesContextBlock}

User Request:
${command || (validatedScreenshots.length > 0 ? 'Analyze the attached screenshot(s) carefully, diagnose every visible APK error, GUI defect, tool issue, or logic problem, and apply the real fixes.' : 'Analyze the attached error log and apply the real fixes.')}`;

      const interactionInput =
        validatedScreenshots.length > 0
          ? [
              ...validatedScreenshots.map((img) => ({
                type: 'image' as const,
                mime_type: img.mimeType,
                data: img.dataBase64,
              })),
              { type: 'text' as const, text: userInput },
            ]
          : userInput;

      // Acknowledge immediately. The provider work continues on the server and the APK polls by requestId.
      if (requestId && !res.headersSent) {
        res.status(202).json({ status: 'accepted', requestId });
      }

      const aiTimeoutMs = 180000;
      let rawText = '';
      // Screenshot requests require the Gemini multimodal input path; never silently drop images on text-only fallbacks.
      const configuredOrder = buildProviderOrder();
      const providerOrder = validatedScreenshots.length > 0
        ? configuredOrder.filter((providerId) => providerId === 'gemini')
        : configuredOrder;
      const providerErrors: string[] = [];

      for (const providerId of providerOrder) {
        try {
          if (providerId === 'gemini') {
            const ai = getGeminiClient();
            let aiTimer: ReturnType<typeof setTimeout> | undefined;
            const interactionPromise = ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        generation_config: {
          thinking_level: isFix || validatedScreenshots.length > 0 ? 'medium' : 'low',
        },
        system_instruction: systemInstruction,
        input: interactionInput,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              actionTaken: { type: 'string', description: 'Clear summary of what APK project/update/fix was applied' },
              diagnosis: {
                type: 'string',
                description: 'Root-cause diagnosis of what was spotted in screenshot(s), build log, GUI, tools, or logic. Match user language (Hinglish/Hindi/English).',
              },
              agentSteps: {
                type: 'array',
                items: { type: 'string' },
                description: 'Concise completed engineering steps in user language',
              },
              filePatches: {
                type: 'array',
                description: 'Optional exact source-file fixes (complete final file contents) for Kotlin/Java/XML/Gradle/Manifest files',
                items: {
                  type: 'object',
                  properties: {
                    path: { type: 'string' },
                    reason: { type: 'string' },
                    content: { type: 'string' },
                  },
                  required: ['path', 'reason', 'content'],
                },
              },
              spec: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  packageName: { type: 'string' },
                  summary: { type: 'string' },
                  minSdk: { type: 'integer' },
                  targetSdk: { type: 'integer' },
                  primaryColor: { type: 'string' },
                  secondaryColor: { type: 'string' },
                  navigationType: { type: 'string', description: 'bottom_nav, tabs, single, or drawer' },
                  domainCategory: { type: 'string' },
                  storageStrategy: { type: 'string' },
                  deviceCompatibility: { type: 'string' },
                  permissionNotes: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        permission: { type: 'string' },
                        reason: { type: 'string' },
                        minApi: { type: 'integer' },
                        maxApi: { type: 'integer' },
                      },
                      required: ['permission', 'reason'],
                    },
                  },
                  dependenciesRationale: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        library: { type: 'string' },
                        purpose: { type: 'string' },
                      },
                      required: ['library', 'purpose'],
                    },
                  },
                  knownLimitations: { type: 'array', items: { type: 'string' } },
                  toolsIncluded: { type: 'array', items: { type: 'string' } },
                  sampleItems: { type: 'array', items: { type: 'string' } },
                  features: { type: 'array', items: { type: 'string' } },
                  architectureNotes: { type: 'array', items: { type: 'string' } },
                  plugins: { type: 'array', items: { type: 'string' } },
                  screens: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        layoutName: { type: 'string' },
                        description: { type: 'string' },
                        components: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              type: { type: 'string' },
                              viewId: { type: 'string' },
                              label: { type: 'string' },
                              hint: { type: 'string' },
                              widthMode: { type: 'string' },
                              actionType: { type: 'string' },
                              actionTarget: { type: 'string' },
                            },
                            required: ['type', 'viewId', 'label', 'widthMode'],
                          },
                        },
                      },
                      required: ['name', 'layoutName', 'description', 'components'],
                    },
                  },
                  tables: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        tableName: { type: 'string' },
                        columns: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              name: { type: 'string' },
                              type: { type: 'string' },
                              isPrimary: { type: 'boolean' },
                              nullable: { type: 'boolean' },
                            },
                            required: ['name', 'type', 'isPrimary', 'nullable'],
                          },
                        },
                      },
                      required: ['name', 'tableName', 'columns'],
                    },
                  },
                  workflows: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        trigger: { type: 'string' },
                        action: { type: 'string' },
                        targetScreen: { type: 'string' },
                        usesPlugin: { type: 'string' },
                      },
                      required: ['trigger', 'action', 'targetScreen'],
                    },
                  },
                },
                required: [
                  'name',
                  'packageName',
                  'summary',
                  'minSdk',
                  'targetSdk',
                  'primaryColor',
                  'secondaryColor',
                  'navigationType',
                  'domainCategory',
                  'storageStrategy',
                  'deviceCompatibility',
                  'permissionNotes',
                  'dependenciesRationale',
                  'knownLimitations',
                  'toolsIncluded',
                  'sampleItems',
                  'features',
                  'architectureNotes',
                  'plugins',
                  'screens',
                  'tables',
                  'workflows',
                ],
              },
            },
            required: ['actionTaken', 'diagnosis', 'agentSteps', 'filePatches', 'spec'],
          },
        },
      })
            const interaction = await Promise.race([
              interactionPromise,
              new Promise<never>((_, reject) => {
                aiTimer = setTimeout(() => reject(new Error('Gemini APK Agent timed out after 240s.')), aiTimeoutMs);
              }),
            ]).finally(() => {
              if (aiTimer) clearTimeout(aiTimer);
            });
            rawText = interaction.output_text?.trim() || '';
            if (!rawText) throw new Error('Empty response received from Gemini APK Agent.');
            recordProviderUsage('gemini', { ok: true, latencyMs: 0 });
          } else {
            const providerResult = await callOpenAiCompatibleProvider({
              providerId,
              systemPrompt: systemInstruction + '\\nReturn only one valid JSON object matching the requested Android project response structure. Do not wrap it in Markdown.',
              userPrompt: userInput,
              maxTokens: 12000,
              jsonMode: true,
              timeoutMs: aiTimeoutMs,
            });
            if (!providerResult.ok) throw new Error(providerResult.error);
            rawText = providerResult.text.trim();
            if (!rawText) throw new Error(`${providerId} returned an empty APK Agent response.`);
          }
          break;
        } catch (providerError) {
          const message = providerError instanceof Error ? providerError.message : String(providerError);
          providerErrors.push(`${providerId}: ${message}`);
          rawText = '';
        }
      }

      if (!rawText) {
        throw new Error(
          providerErrors.length
            ? `All configured AI providers failed. ${providerErrors.join(' | ')}`
            : validatedScreenshots.length > 0
              ? 'Screenshot analysis requires GEMINI_API_KEY; no Gemini provider is configured.'
              : 'No AI provider is configured.'
        );
      }

      const parsed = JSON.parse(rawText);
      // Server-side quality gate: validate workflow wiring and supported actions before returning the spec.
      const spec = parsed?.spec;
      const validation = validateApkProjectSpec(spec);
      if (!validation.valid) {
        throw new Error(
          `ZERO-DUMMY QUALITY GATE BLOCKED this APK response: ${validation.problems.join('; ')}. Regenerate the specification and connect every advertised workflow before returning it.`
        );
      }
      if (validation.warnings.length > 0 && spec && typeof spec === 'object') {
        spec.knownLimitations = Array.isArray(spec.knownLimitations) ? spec.knownLimitations : [];
        spec.knownLimitations.push(...validation.warnings.map((warning) => `Quality review: ${warning}`));
      }

      const safeFilePatches = (Array.isArray(parsed?.filePatches) ? parsed.filePatches : []).filter((p: any) => {
        const fp = typeof p?.path === 'string' ? p.path.replace(/\\/g, '/').trim() : '';
        return (
          fp.length > 0 &&
          !fp.startsWith('/') &&
          !/^[A-Za-z]:/.test(fp) &&
          !fp.split('/').some((seg: string) => seg === '..') &&
          typeof p?.content === 'string' &&
          p.content.length <= 200000
        );
      });

      // Audit the complete known project view: existing files plus AI replacements.
      // A cross-file feature can be wired across an existing file and a newly generated patch.
      const auditedProjectFiles = new Map<string, string>(
        safeProjectFiles.map((file) => [file.path, file.content])
      );
      for (const patch of safeFilePatches) auditedProjectFiles.set(patch.path, patch.content);
      const auditFiles = [...auditedProjectFiles.entries()].map(([filePath, content]) => ({
        path: filePath,
        content,
      }));

      const sourceAudit = auditAndroidSourceFiles(auditFiles);
      const sourceErrors = sourceAudit.findings.filter((finding) => finding.severity === 'error');
      if (sourceErrors.length > 0) {
        throw new Error(
          `ZERO-DUMMY SOURCE AUDIT BLOCKED this response: ${sourceErrors.map((finding) => `${finding.file}: ${finding.message}`).join('; ')}. Regenerate the affected source files with real connected implementations.`
        );
      }
      const featureImplementationAudit = auditAndroidFeatureImplementation(spec, auditFiles);
      if (!featureImplementationAudit.valid) {
        throw new Error(
          `ZERO-DUMMY FEATURE AUDIT BLOCKED this response: ${featureImplementationAudit.findings.map((finding) => finding.message).join('; ')}. Implement the claimed feature with the matching native Android API before returning the APK project.`
        );
      }
      const configAudit = auditAndroidProjectConfig(auditFiles);
      const patchValidation = validateAndroidPatches(safeFilePatches, safeProjectFiles);
      if (!patchValidation.accepted) {
        throw new Error(`ZERO-DUMMY PATCH VALIDATION BLOCKED this response: ${patchValidation.findings.filter((finding) => finding.severity === 'error').map((finding) => `${finding.file}: ${finding.message}`).join('; ')}. Regenerate complete source files without deleting existing working functionality.`);
      }

      const responsePayload = {
        mode,
        source: 'cloud',
        screenshotsAnalyzed: validatedScreenshots.length,
        ...parsed,
        filePatches: safeFilePatches,
        sourceAudit,
        featureImplementationAudit,
        configAudit,
        patchValidation,
      };
      if (requestId) {
        agentJobs.set(requestId, { status: 'done', result: responsePayload, updatedAt: Date.now() });
      }
      if (!res.headersSent && !res.writableEnded) {
        res.json(responsePayload);
      }
    } catch (err) {
      const mapped = extractGeminiError(err);
      if (requestId) {
        agentJobs.set(requestId, {
          status: 'error',
          error: mapped.message,
          statusCode: mapped.status,
          updatedAt: Date.now(),
        });
      }
      if (!res.headersSent && !res.writableEnded) {
        res.status(mapped.status).json({ error: mapped.message });
      }
    }
  });

  // AI App Architect: Generate structured Native Android Project Specification
  app.post('/api/ai/architect', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const language = req.body?.language === 'java' ? 'java' : 'kotlin';
      if (!prompt) {
        res.status(400).json({ error: 'Please describe the Android app you want to build.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are the AI App Architect inside Nice App Factory, a Native Android IDE that builds real Kotlin/Java + Android XML + Room SQLite projects (never WebView fakes).
Given a user idea in Hindi, Hinglish, or English, design a practical, realistic Native Android project specification.
Use clean lowercase snake_case IDs and valid Android package names (com.nicefactory.<slug>).
Keep component types strictly within: toolbar, text, button, input, card, image, list, tabs.
Keep plugin IDs strictly within: media3, camerax, gps, bluetooth, room, notifications, biometrics, sensors.
Write concise, helpful feature descriptions matching the user's language.`,
        input: `Design a complete Native Android (${language.toUpperCase()}) project specification for:\n"${prompt}"`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Short app display name' },
              packageName: { type: 'string', description: 'Valid Android package name' },
              summary: { type: 'string', description: '2-sentence app architecture summary' },
              minSdk: { type: 'integer' },
              targetSdk: { type: 'integer' },
              primaryColor: { type: 'string', description: 'Hex color like #0D9488' },
              features: { type: 'array', items: { type: 'string' } },
              architectureNotes: { type: 'array', items: { type: 'string' } },
              plugins: { type: 'array', items: { type: 'string' } },
              screens: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    layoutName: { type: 'string', description: 'snake_case XML name like activity_main' },
                    description: { type: 'string' },
                    components: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          type: { type: 'string' },
                          viewId: { type: 'string', description: 'camelCase Android view id' },
                          label: { type: 'string' },
                          hint: { type: 'string' },
                          widthMode: { type: 'string', description: 'match_parent or wrap_content' },
                        },
                        required: ['type', 'viewId', 'label', 'widthMode'],
                      },
                    },
                  },
                  required: ['name', 'layoutName', 'description', 'components'],
                },
              },
              tables: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', description: 'PascalCase Room entity name' },
                    tableName: { type: 'string', description: 'snake_case SQLite table name' },
                    columns: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          type: { type: 'string', description: 'Int, Long, String, Boolean, Double' },
                          isPrimary: { type: 'boolean' },
                          nullable: { type: 'boolean' },
                        },
                        required: ['name', 'type', 'isPrimary', 'nullable'],
                      },
                    },
                  },
                  required: ['name', 'tableName', 'columns'],
                },
              },
              workflows: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    trigger: { type: 'string' },
                    action: { type: 'string' },
                    targetScreen: { type: 'string' },
                    usesPlugin: { type: 'string' },
                  },
                  required: ['trigger', 'action', 'targetScreen'],
                },
              },
            },
            required: [
              'name',
              'packageName',
              'summary',
              'minSdk',
              'targetSdk',
              'primaryColor',
              'features',
              'architectureNotes',
              'plugins',
              'screens',
              'tables',
              'workflows',
            ],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty response received from Gemini.');
      }
      const spec = JSON.parse(rawText);
      res.json({ spec });
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // AI Design Mode: Convert natural language into Android XML components for the active screen
  app.post('/api/ai/design', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const screenName = typeof req.body?.screenName === 'string' ? req.body.screenName : 'Main Screen';
      const existingComponents = Array.isArray(req.body?.existingComponents) ? req.body.existingComponents : [];

      if (!prompt) {
        res.status(400).json({ error: 'Please describe the layout changes you want.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are the AI GUI Designer inside Nice App Factory.
Design native Android screen components that compile directly into ConstraintLayout/LinearLayout XML.
Allowed component types: toolbar, text, button, input, card, image, list, tabs.
Return a clean ordered array of components plus a short explanation of what changed.`,
        input: `Screen: ${screenName}
Current components: ${JSON.stringify(existingComponents)}
Requested design change: "${prompt}"`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              primaryColor: { type: 'string' },
              components: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string' },
                    viewId: { type: 'string' },
                    label: { type: 'string' },
                    hint: { type: 'string' },
                    widthMode: { type: 'string' },
                  },
                  required: ['type', 'viewId', 'label', 'widthMode'],
                },
              },
            },
            required: ['summary', 'components'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty design response from Gemini.');
      }
      res.json(JSON.parse(rawText));
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // AI Iterative Change & Rebuild: Modify existing Android project according to user request
  app.post('/api/ai/modify', async (req, res) => {
    try {
      const changeRequest =
        typeof req.body?.changeRequest === 'string' ? req.body.changeRequest.trim() : '';
      const currentProject = req.body?.currentProject;

      if (!changeRequest) {
        res.status(400).json({ error: 'Please describe what change you want to make in your app.' });
        return;
      }
      if (!currentProject || typeof currentProject !== 'object') {
        res.status(400).json({ error: 'Current project specification is required.' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are the Iterative Change & Rebuild Engine inside Nice App Factory.
You receive an existing Native Android project specification and a user's change request in Hindi, Hinglish, or English.
Apply ONLY the requested changes while carefully preserving all existing unrelated screens, components, database tables, plugins, and workflows.
Allowed component types: toolbar, text, button, input, card, image, list, tabs.
Allowed plugin IDs: media3, camerax, gps, bluetooth, room, notifications, biometrics, sensors.
Write a clear changeSummary explaining exactly what changed so the user can review it before generating the new APK version.`,
        input: `Current Project Specification:
${JSON.stringify({
  name: currentProject.name,
  packageName: currentProject.packageName,
  summary: currentProject.summary,
  primaryColor: currentProject.primaryColor,
  features: currentProject.features,
  plugins: currentProject.plugins,
  screens: currentProject.screens,
  tables: currentProject.tables,
  workflows: currentProject.workflows,
})}

User Change Request:
"${changeRequest}"`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              changeSummary: { type: 'string' },
              changedAreas: { type: 'array', items: { type: 'string' } },
              spec: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  packageName: { type: 'string' },
                  summary: { type: 'string' },
                  primaryColor: { type: 'string' },
                  features: { type: 'array', items: { type: 'string' } },
                  plugins: { type: 'array', items: { type: 'string' } },
                  screens: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        layoutName: { type: 'string' },
                        description: { type: 'string' },
                        components: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              type: { type: 'string' },
                              viewId: { type: 'string' },
                              label: { type: 'string' },
                              hint: { type: 'string' },
                              widthMode: { type: 'string' },
                            },
                            required: ['type', 'viewId', 'label', 'widthMode'],
                          },
                        },
                      },
                      required: ['name', 'layoutName', 'description', 'components'],
                    },
                  },
                  tables: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        name: { type: 'string' },
                        tableName: { type: 'string' },
                        columns: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              name: { type: 'string' },
                              type: { type: 'string' },
                              isPrimary: { type: 'boolean' },
                              nullable: { type: 'boolean' },
                            },
                            required: ['name', 'type', 'isPrimary', 'nullable'],
                          },
                        },
                      },
                      required: ['name', 'tableName', 'columns'],
                    },
                  },
                  workflows: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        trigger: { type: 'string' },
                        action: { type: 'string' },
                        targetScreen: { type: 'string' },
                        usesPlugin: { type: 'string' },
                      },
                      required: ['trigger', 'action', 'targetScreen'],
                    },
                  },
                },
                required: [
                  'name',
                  'packageName',
                  'summary',
                  'primaryColor',
                  'features',
                  'plugins',
                  'screens',
                  'tables',
                  'workflows',
                ],
              },
            },
            required: ['changeSummary', 'changedAreas', 'spec'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty modification response from Gemini.');
      }
      res.json(JSON.parse(rawText));
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  function extractServerErrorDigest(rawLog: string, maxChars = 14000): string {
    const clean = (rawLog || '').replace(/\r\n/g, '\n');
    const lines = clean.split('\n');
    const matchedIdx = new Set<number>();
    const errRe = /(^\s*e:\s+|FAILURE:|BUILD FAILED|What went wrong|Execution failed for task|Unresolved reference|cannot find symbol|ERROR:\s*AAPT|error:\s*resource|Android resource linking failed|Manifest merger failed|Could not resolve|Could not find|room\.schemaLocation|kapt|ksp|FATAL EXCEPTION|FAILED$)/i;
    for (let i = 0; i < lines.length; i++) {
      if (errRe.test(lines[i])) {
        for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 3); j++) {
          matchedIdx.add(j);
        }
      }
    }
    const digestLines = Array.from(matchedIdx)
      .sort((a, b) => a - b)
      .map((i) => lines[i]);
    const digest = digestLines.join('\n').trim();
    const tail = clean.slice(-8000);
    if (!digest) return clean.slice(-maxChars);
    const combined = `=== KEY ERROR LINES ===\n${digest.slice(0, 6000)}\n\n=== LOG TAIL ===\n${tail}`;
    return combined.slice(0, maxChars);
  }

  // AI Build Recovery API: analyze a real CI failure and return verified, file-scoped patches.
  // The caller must still run Gradle again; this endpoint never reports a build as successful.
  const buildRepairRequests = new Map<string, { count: number; resetAt: number }>();
  app.post('/api/ai/repair-build', async (req, res) => {
    try {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const now = Date.now();
      const current = buildRepairRequests.get(ip);
      if (current && current.resetAt > now && current.count >= 12) {
        res.status(429).json({ error: 'Build repair rate limit reached. Try again later.' });
        return;
      }
      const windowState = current && current.resetAt > now
        ? current
        : { count: 0, resetAt: now + 15 * 60 * 1000 };
      windowState.count += 1;
      buildRepairRequests.set(ip, windowState);

      const buildLog = typeof req.body?.buildLog === 'string' ? req.body.buildLog.slice(-60000) : '';
      const projectPath = typeof req.body?.projectPath === 'string' ? req.body.projectPath.trim() : '';
      const files = req.body?.files && typeof req.body.files === 'object' && !Array.isArray(req.body.files)
        ? req.body.files as Record<string, unknown>
        : {};
      if (!buildLog || !/^generated-apps\/[a-z0-9][a-z0-9-]{0,40}$/.test(projectPath)) {
        res.status(400).json({ error: 'A valid generated project path and build log are required.' });
        return;
      }
      const safeFiles: Record<string, string> = {};
      for (const [name, value] of Object.entries(files).slice(0, 80)) {
        if (typeof value !== 'string' || value.length > 180000) continue;
        const clean = name.replace(/\\/g, '/').replace(/^\/+/, '');
        const isUnsafe = clean.split('/').some((part) => part === '..' || part === '.');
        const isAllowedExt = /\.(kt|java|kts|gradle|xml|properties)$/.test(clean);
        if (!clean || isUnsafe || !isAllowedExt) continue;
        // Accept both generated-apps/<slug>/... and plain relative project paths (app/src/..., build.gradle.kts)
        safeFiles[clean] = value;
      }
      if (Object.keys(safeFiles).length === 0) {
        res.status(400).json({ error: 'No eligible Android source files were supplied for repair.' });
        return;
      }

      const logDigest = extractServerErrorDigest(buildLog, 14000);
      // Deterministic CI classification is supplied alongside the raw log so the repair model
      // can prioritize concrete evidence and inspect source before proposing changes.
      const failureDiagnosis = diagnoseAndroidBuildFailure(logDigest);
      const ai = getGeminiClient();
      let repairTimer: ReturnType<typeof setTimeout> | null = null;
      const interactionPromise = ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        generation_config: {
          thinking_level: 'medium',
        },
        system_instruction: `You are the autonomous Android CI Build Recovery Engineer for Nice App Factory.
Diagnose the supplied real Gradle/Kotlin/Java/Room/KSP/AAPT2/manifest/JUnit build failure. Return ONLY minimal, correct patches to existing files.
Rules:
- Preserve app behavior and architecture; never delete features, tests, permissions, database data, or unrelated code.
- Never silence errors with empty catch blocks or weaken validation.
- Check imports, ViewBinding snake_case-vs-camelCase field names, XML IDs, Kotlin 2.0 compatibility, AGP 8.5.2, Gradle 8.7, Room 2.6.1, KSP 2.0.20-1.0.25, and unit test JVM safety.
- Room: @PrimaryKey(autoGenerate=true) must use Int or Long. Only include ksp("androidx.room:room-compiler:...") when id("com.google.devtools.ksp") plugin is applied.
 - Only patch paths that EXACTLY match keys in Available project files, and return the COMPLETE replacement content for each patched file.
- If a file does not need changes, do NOT include it in patches. Never claim the build passed — Gradle must verify it.
- Treat the structured failure classification as a hypothesis backed by its evidence, not as proof. Inspect source/configuration files and resolve the earliest root cause; do not patch based only on the category label.
- If the category is unknown or confidence is low, state uncertainty and inspect the raw log/source before making a narrow patch.`,
        input: `Project: ${projectPath}\nStructured CI failure diagnosis:\n${JSON.stringify(failureDiagnosis)}\n\nBuild failure log:\n${logDigest}\n\nAvailable project files (path => complete contents):\n${JSON.stringify(safeFiles)}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              diagnosis: { type: 'string' },
              patches: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    path: { type: 'string' },
                    content: { type: 'string' },
                    reason: { type: 'string' }
                  },
                  required: ['path', 'content', 'reason']
                }
              },
              verification: { type: 'string' }
            },
            required: ['diagnosis', 'patches', 'verification']
          }
        }
      });

      const interaction = await Promise.race([
        interactionPromise,
        new Promise<never>((_, reject) => {
          repairTimer = setTimeout(() => {
            reject(new Error('AI build repair timed out after 55s. Please try again.'));
          }, 55000);
        }),
      ]).finally(() => {
        if (repairTimer) clearTimeout(repairTimer);
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) throw new Error('AI returned an empty build-repair response.');
      const result = JSON.parse(rawText) as {
        diagnosis?: string;
        patches?: Array<{ path: string; content: string; reason: string }>;
        verification?: string;
      };
      const prefix = projectPath + '/';
      const patches = (Array.isArray(result.patches) ? result.patches : [])
        .map((patch) => {
          if (!patch || typeof patch.path !== 'string' || typeof patch.content !== 'string') return null;
          const rawPath = patch.path.replace(/\\/g, '/').replace(/^\/+/, '');
          const matchedKey = Object.prototype.hasOwnProperty.call(safeFiles, rawPath)
            ? rawPath
            : Object.prototype.hasOwnProperty.call(safeFiles, `${prefix}${rawPath}`)
              ? `${prefix}${rawPath}`
              : rawPath.startsWith(prefix) && Object.prototype.hasOwnProperty.call(safeFiles, rawPath.slice(prefix.length))
                ? rawPath.slice(prefix.length)
                : null;
          if (!matchedKey) return null;
          if (!patch.content.trim() || patch.content.length > 180000) return null;
          if (patch.content === safeFiles[matchedKey]) return null;
          return {
            path: matchedKey,
            content: patch.content,
            reason: typeof patch.reason === 'string' && patch.reason.trim() ? patch.reason.trim() : 'Fixed build error',
          };
        })
        .filter((p): p is { path: string; content: string; reason: string } => Boolean(p));

      // Apply the same anti-wipe guard used by the main agent before returning repair patches.
      // Compare only against the exact source files supplied for this repair request.
      const patchValidation = validateAndroidPatches(
        patches.map((patch) => ({ path: patch.path, content: patch.content })),
        Object.entries(safeFiles).map(([filePath, content]) => ({ path: filePath, content }))
      );
      if (!patchValidation.accepted) {
        res.status(422).json({
          error: 'AI repair patch blocked because it may destructively replace existing Android source.',
          failureDiagnosis,
          patchValidation,
          patches: [],
        });
        return;
      }

      res.json({
        diagnosis: result.diagnosis || 'Build error analyzed.',
        failureDiagnosis,
        patches,
        patchValidation,
        verification: result.verification || 'Re-run GitHub Actions Gradle build to verify.',
      });
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // AI Automatic Error Repair: Diagnose real build log and produce targeted source patch
  app.post('/api/ai/repair', async (req, res) => {
    try {
      const errorLog = typeof req.body?.errorLog === 'string' ? req.body.errorLog.trim() : '';
      const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath : '';
      const fileContent = typeof req.body?.fileContent === 'string' ? req.body.fileContent : '';
      const screenshotBase64 =
        typeof req.body?.screenshotBase64 === 'string' ? req.body.screenshotBase64.trim() : '';
      const screenshotMimeType =
        typeof req.body?.screenshotMimeType === 'string' ? req.body.screenshotMimeType.trim() : '';

      if (!errorLog) {
        res.status(400).json({ error: 'Please paste a Gradle, Kotlin, Java, AAPT2, or Manifest error log.' });
        return;
      }

      if (screenshotBase64) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(screenshotMimeType)) {
          res.status(400).json({ error: 'Unsupported temporary screenshot format. Use PNG, JPEG, or WebP.' });
          return;
        }
        if (screenshotBase64.length > 3.6 * 1024 * 1024) {
          res.status(413).json({ error: 'Temporary screenshot exceeds size limit (~2.5 MB image max).' });
          return;
        }
      }

      const digestedLog = errorLog.length > 8000 ? extractServerErrorDigest(errorLog, 12000) : errorLog;
      const textPrompt = `Build Error Log:
${digestedLog}

Target File: ${filePath || 'unknown'}
Current File Content:
${fileContent || '(No file content attached)'}${
        screenshotBase64
          ? '\n\nA temporary bug-report screenshot is attached. Inspect visible layout, crash dialog, stack trace, or rendering clues without storing or inventing details.'
          : ''
      }`;

      const ai = getGeminiClient();
      let singleRepairTimer: ReturnType<typeof setTimeout> | null = null;
      const interactionPromise = ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        generation_config: {
          thinking_level: 'medium',
        },
        system_instruction: `You are the AI Build Repair Engine inside Nice App Factory.
Analyze real Android build errors (Gradle, kotlinc, javac, AAPT2, Manifest merger, D8/R8) and optional temporary screenshots.
Apply the MOBILE-EXCEL stability standards when fixing crashes, ANRs, dark-mode contrast defects, keyboard/Back bugs, temp storage leaks, or ViewBinding snake_case-vs-camelCase mismatches.
Never hide errors or suggest suppressing warnings with fake success.
Identify the exact root cause, provide an impact check, and return a clean patched version of the provided source file when applicable.`,
        input: screenshotBase64
          ? [
              { type: 'image', mime_type: screenshotMimeType, data: screenshotBase64 },
              { type: 'text', text: textPrompt },
            ]
          : textPrompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              errorCategory: { type: 'string' },
              rootCause: { type: 'string' },
              impactCheck: { type: 'string' },
              recommendedSteps: { type: 'array', items: { type: 'string' } },
              targetFile: { type: 'string' },
              patchedContent: { type: 'string', description: 'Complete corrected file content when target file content was provided' },
              patchSummary: { type: 'string' },
              verifyCommand: { type: 'string' },
            },
            required: [
              'errorCategory',
              'rootCause',
              'impactCheck',
              'recommendedSteps',
              'targetFile',
              'patchedContent',
              'patchSummary',
              'verifyCommand',
            ],
          },
        },
      });

      const interaction = await Promise.race([
        interactionPromise,
        new Promise<never>((_, reject) => {
          singleRepairTimer = setTimeout(() => {
            reject(new Error('AI repair request timed out after 55s. Please try again.'));
          }, 55000);
        }),
      ]).finally(() => {
        if (singleRepairTimer) clearTimeout(singleRepairTimer);
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty repair response from Gemini.');
      }
      res.json(JSON.parse(rawText));
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Multimodal Screenshot UI Defect Inspector (uses Gemini Vision when GEMINI_API_KEY is configured)
  app.post('/api/ai/inspect-screenshot', async (req, res) => {
    try {
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'image/png';
      const appName = typeof req.body?.appName === 'string' ? req.body.appName.trim().slice(0, 80) : 'Android App';

      if (!imageBase64 || !['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
        res.status(400).json({ error: 'Provide a valid PNG, JPEG, or WebP screenshot.' });
        return;
      }
      if (imageBase64.length > 3.6 * 1024 * 1024) {
        res.status(413).json({ error: 'Screenshot payload is too large (max ~2.5 MB image).' });
        return;
      }

      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction: `You are a Principal Android UI/UX & Accessibility Inspector.
Review the attached Android app screenshot honestly. Identify visual alignment, contrast, touch-target (<48dp), clipping, overflow, typography, and RTL/responsive defects with concrete Material 3 XML fixes. Never invent defects that aren't visible.`,
        input: [
          { type: 'image', mime_type: mimeType, data: imageBase64 },
          { type: 'text', text: `Inspect this screenshot from "${appName}" for UI, responsive layout, readability, and accessibility defects.` },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              summary: { type: 'string' },
              strengths: { type: 'array', items: { type: 'string' } },
              issues: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    area: { type: 'string' },
                    severity: { type: 'string', description: 'high, medium, or low' },
                    issue: { type: 'string' },
                    fix: { type: 'string' },
                  },
                  required: ['area', 'severity', 'issue', 'fix'],
                },
              },
            },
            required: ['summary', 'strengths', 'issues'],
          },
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('Empty screenshot inspection response from Gemini.');
      }
      res.json({ ...JSON.parse(rawText), tempRetention: 'none' });
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Strict Temporary File Auto-Deletion Policy endpoints (session-scoped under OS tmpdir only)
  const ALLOWED_TEMP_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'text/plain',
    'text/markdown',
    'application/json',
    'application/xml',
    'text/xml',
    'application/pdf',
    'text/x-log',
    'application/octet-stream',
  ]);

  app.post('/api/temp-session/start', (req, res) => {
    try {
      const requestedId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : undefined;
      const ttlMs = typeof req.body?.ttlMs === 'number' ? req.body.ttlMs : DEFAULT_TEMP_TTL_MS;
      const meta = tempSessionStore.startSession(requestedId, ttlMs);
      res.json({
        ok: true,
        sessionId: meta.sessionId,
        ttlMs: meta.ttlMs,
        state: meta.state,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create temporary session.' });
    }
  });

  app.post('/api/temp-session/upload', (req, res) => {
    try {
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : 'attachment.bin';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : 'application/octet-stream';
      const base64 = typeof req.body?.base64 === 'string' ? req.body.base64 : '';
      const kind = req.body?.kind === 'thumbnail' ? 'thumbnail' : 'file';

      if (!isValidSessionId(sessionId)) {
        res.status(400).json({ error: 'Invalid temporary session ID.' });
        return;
      }
      if (!ALLOWED_TEMP_MIMES.has(mimeType)) {
        res.status(400).json({ error: `Unsupported attachment MIME type: ${mimeType}` });
        return;
      }
      if (!base64 || base64.length > Math.ceil(MAX_TEMP_ATTACHMENT_BYTES * 1.45)) {
        res.status(413).json({ error: 'Temporary attachment exceeds 4 MB limit or is empty.' });
        return;
      }

      const saved = tempSessionStore.saveAttachment({ sessionId, fileName, mimeType, base64, kind });
      res.json({ ok: true, file: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to store temporary attachment.' });
    }
  });

  app.get('/api/temp-session/status', (req, res) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : '';
    if (!isValidSessionId(sessionId)) {
      res.status(400).json({ error: 'Invalid temporary session ID.' });
      return;
    }
    const status = tempSessionStore.listSessionFiles(sessionId);
    res.json({ ok: true, sessionId, ...status });
  });

  app.post('/api/temp-session/mark-cleanup', (req, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (!isValidSessionId(sessionId)) {
      res.status(400).json({ error: 'Invalid temporary session ID.' });
      return;
    }
    const marked = tempSessionStore.markForCleanup(sessionId);
    res.json({ ok: marked, sessionId, state: 'marked_for_cleanup' });
  });

  app.post('/api/temp-session/end', (req, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (!isValidSessionId(sessionId)) {
      res.status(400).json({ error: 'Invalid temporary session ID.' });
      return;
    }
    const outcome = tempSessionStore.clearSession(sessionId);
    if (!outcome.verified) {
      res.status(500).json(outcome);
      return;
    }
    res.json(outcome);
  });

  app.post('/api/temp-session/sweep', (req, res) => {
    const activeIds = Array.isArray(req.body?.activeSessionIds)
      ? new Set<string>(
          req.body.activeSessionIds.filter(
            (id: unknown): id is string => typeof id === 'string' && isValidSessionId(id)
          )
        )
      : new Set<string>();
    const result = tempSessionStore.sweepExpiredSessions(Date.now(), activeIds);
    res.json({ ok: result.failedSessions === 0, ...result });
  });

  // Online Programming Workspace Assistant: Code generation, explanation, and targeted fixes ONLY.
  // Never runs code or invokes any interpreter/shell.
  app.post('/api/ai/workspace', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 6000) : '';
      const task = typeof req.body?.task === 'string' ? req.body.task : 'generate';
      const field = typeof req.body?.field === 'string' ? req.body.field.trim().slice(0, 60) : 'auto';
      const activeFilePath = typeof req.body?.activeFilePath === 'string' ? req.body.activeFilePath.trim().slice(0, 240) : '';
      const selectedCode = typeof req.body?.selectedCode === 'string' ? req.body.selectedCode.slice(0, 30000) : '';
      const rawFiles = Array.isArray(req.body?.files) ? req.body.files : [];

      if (!prompt) {
        res.status(400).json({ error: 'Please describe what code you want to generate, explain, or fix.' });
        return;
      }

      const safeFiles: Array<{ path: string; content: string }> = [];
      for (const item of rawFiles.slice(0, 12)) {
        const p = typeof item?.path === 'string' ? item.path.replace(/\\/g, '/').trim() : '';
        const c = typeof item?.content === 'string' ? item.content : '';
        if (!p || p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').some((seg: string) => seg === '..')) continue;
        if (c.length > 100000) continue;
        safeFiles.push({ path: p, content: c });
      }

      const taskInstruction: Record<string, string> = {
        generate: 'Generate clean, complete, well-structured code and any needed project files strictly matching the user request.',
        fix: 'Inspect the supplied project files carefully. Identify syntax errors, logical bugs, missing imports, or anti-patterns. Explain each root cause and return minimal corrected full-file contents in changes.',
        explain: 'Explain the code, architecture, bugs, and improvement ideas clearly. Leave changes empty [] unless a small fix was explicitly requested.',
        modify_selection: 'Modify ONLY the selected snippet inside the active file while preserving every unrelated line byte-for-byte. Return the complete updated active file in changes.',
        scaffold: 'Design the missing files and folder structure for the requested project (including config/requirements/README where appropriate) without overwriting unrelated existing files.',
      };

      const systemPrompt = `You are a Principal Software Engineer & Data Science Specialist inside Nice App Factory's Programming Workspace.
STRICT RULES:
1. You are a CODE GENERATION, EXPLANATION, AND FIXING ASSISTANT ONLY. Never instruct the app to execute code internally or pretend you executed/tested the code.
2. You support ALL major languages and fields: Android (Kotlin/Java), Python, Data Science & ML/DL (NumPy, Pandas, Matplotlib, Seaborn, Scikit-learn, PyTorch, TensorFlow), C, C++, C#, JavaScript, TypeScript, HTML, CSS, React, Node.js, SQL/Databases, APIs, Game Dev, AI/Automation, Desktop & Mobile.
3. Understand the user's existing project files and dependencies before proposing edits.
4. Preserve unrelated files and unrelated code inside edited files. Never delete working features.
5. For every proposed change, return the COMPLETE final file content for that path so the user can review an exact line-by-line diff before applying.
6. Use clean relative file paths only (no leading '/', no '..', no drive letters).
7. Return STRICT JSON only with keys: summary (string), chosenStack (string[]), issues (array of {filePath, line?, severity, title, cause, suggestion}), changes (array of {path, action, reason, content}), notes (string[]).`;

      const userPrompt = `Field/Domain: ${field}
Task Mode: ${task} — ${taskInstruction[task] || taskInstruction.generate}
Active File: ${activeFilePath || '(none)'}
${selectedCode ? `Selected Code Snippet:\n\`\`\`\n${selectedCode}\n\`\`\`\n` : ''}
Project Files (${safeFiles.length}):
${safeFiles.length > 0 ? JSON.stringify(safeFiles) : '(No project files loaded yet)'}

User Request:
${prompt}`;

      const requestedProvider: ServerAiProviderId | null = isValidProviderId(req.body?.providerId)
        ? req.body.providerId
        : null;
      const order: ServerAiProviderId[] = requestedProvider
        ? [requestedProvider, ...buildProviderOrder().filter((p) => p !== requestedProvider)]
        : buildProviderOrder();

      let lastErrMsg = 'No configured AI provider available on the server.';
      let lastStatus = 503;

      for (const providerId of order) {
        if (!getProviderApiKey(providerId)) {
          lastErrMsg = `${getProviderDefinition(providerId)?.envVar || providerId} is not configured in the server environment.`;
          continue;
        }
        const t0 = Date.now();
        try {
          let rawText = '';
          let modelLabel: string = providerId;
          if (providerId === 'gemini') {
            const ai = getGeminiClient();
            const interaction = await ai.interactions.create({
              model: 'gemini-helium',
              store: false,
              generation_config: { thinking_level: 'high' },
              system_instruction: systemPrompt,
              input: userPrompt,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    summary: { type: 'string', description: 'Concise explanation of the solution, architecture, or root cause.' },
                    chosenStack: { type: 'array', items: { type: 'string' }, description: 'Languages, frameworks, or libraries selected.' },
                    issues: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          filePath: { type: 'string' },
                          line: { type: 'integer' },
                          severity: { type: 'string', description: 'error, warning, or info' },
                          title: { type: 'string' },
                          cause: { type: 'string' },
                          suggestion: { type: 'string' },
                        },
                        required: ['filePath', 'severity', 'title', 'cause', 'suggestion'],
                      },
                    },
                    changes: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          path: { type: 'string' },
                          action: { type: 'string', description: 'create or modify' },
                          reason: { type: 'string' },
                          content: { type: 'string', description: 'Complete final file contents.' },
                        },
                        required: ['path', 'action', 'reason', 'content'],
                      },
                    },
                    notes: { type: 'array', items: { type: 'string' }, description: 'Important caveats, setup notes, or manual verification steps.' },
                  },
                  required: ['summary', 'chosenStack', 'issues', 'changes', 'notes'],
                },
              },
            });
            rawText = interaction.output_text?.trim() || '';
            if (!rawText) throw new Error('Empty response received from Gemini Programming Assistant.');
            recordProviderUsage('gemini', { ok: true, latencyMs: Date.now() - t0 });
            modelLabel = 'gemini-helium';
          } else {
            const alt = await callOpenAiCompatibleProvider({
              providerId,
              systemPrompt,
              userPrompt,
              jsonMode: true,
            });
            if (!alt.ok) {
              lastErrMsg = alt.error;
              lastStatus = alt.status;
              continue;
            }
            rawText = alt.text;
            modelLabel = `${providerId}:${alt.model}`;
          }

          const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
          const parsed = JSON.parse(cleanedJson);
          const safeChanges = (Array.isArray(parsed?.changes) ? parsed.changes : []).filter((ch: any) => {
            const p = typeof ch?.path === 'string' ? ch.path.replace(/\\/g, '/').trim() : '';
            return (
              p.length > 0 &&
              !p.startsWith('/') &&
              !/^[A-Za-z]:/.test(p) &&
              !p.split('/').some((seg: string) => seg === '..') &&
              typeof ch?.content === 'string' &&
              ch.content.length <= 200000
            );
          });

          res.json({
            source: `online-${providerId}`,
            providerId,
            modelLabel,
            summary: typeof parsed?.summary === 'string' ? parsed.summary : 'Analysis complete.',
            chosenStack: Array.isArray(parsed?.chosenStack) ? parsed.chosenStack.slice(0, 12) : [],
            issues: Array.isArray(parsed?.issues) ? parsed.issues.slice(0, 40) : [],
            changes: safeChanges.slice(0, 20),
            notes: Array.isArray(parsed?.notes) ? parsed.notes.slice(0, 12) : [],
          });
          return;
        } catch (err) {
          const mapped = providerId === 'gemini' ? extractGeminiError(err) : { status: 502, message: err instanceof Error ? err.message : 'Provider failed.' };
          if (providerId === 'gemini') {
            recordProviderUsage('gemini', { ok: false, latencyMs: Date.now() - t0, error: mapped.message });
          }
          lastErrMsg = mapped.message;
          lastStatus = mapped.status;
        }
      }

      res.status(lastStatus).json({ error: lastErrMsg });
    } catch (err) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Server-side AI Providers status, routing preferences, and live connection test (no keys exposed to client)
  app.get('/api/ai/providers', (_req, res) => {
    res.json(getPublicProvidersSnapshot());
  });

  app.post('/api/ai/providers/preferences', (req, res) => {
    const primaryProvider = isValidProviderId(req.body?.primaryProvider) ? req.body.primaryProvider : undefined;
    const backupProvider =
      req.body?.backupProvider === 'none' || isValidProviderId(req.body?.backupProvider)
        ? req.body.backupProvider
        : undefined;
    const autoFallback = typeof req.body?.autoFallback === 'boolean' ? req.body.autoFallback : undefined;
    saveProviderPreferences({ primaryProvider, backupProvider, autoFallback });
    res.json({ ok: true, ...getPublicProvidersSnapshot() });
  });

  app.post('/api/ai/providers/test', async (req, res) => {
    const providerId = req.body?.providerId;
    if (!isValidProviderId(providerId)) {
      res.status(400).json({ ok: false, error: 'Unknown provider ID.' });
      return;
    }
    const def = getProviderDefinition(providerId)!;
    if (!getProviderApiKey(providerId)) {
      const err = `${def.envVar} is not configured in the server environment (.env / hosting Secrets).`;
      recordProviderUsage(providerId, { ok: false, latencyMs: 0, error: err });
      res.status(503).json({ ok: false, providerId, error: err, snapshot: getPublicProvidersSnapshot() });
      return;
    }
    const t0 = Date.now();
    if (providerId === 'gemini') {
      try {
        const ai = getGeminiClient();
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          store: false,
          input: 'Reply with OK only.',
        });
        const latencyMs = Date.now() - t0;
        const ok = Boolean(interaction.output_text?.trim());
        recordProviderUsage('gemini', { ok, latencyMs, error: ok ? undefined : 'Empty reply' });
        res.json({
          ok,
          providerId,
          latencyMs,
          message: ok ? `Gemini API responded in ${latencyMs} ms.` : 'Gemini returned an empty response.',
          snapshot: getPublicProvidersSnapshot(),
        });
      } catch (err) {
        const latencyMs = Date.now() - t0;
        const mapped = extractGeminiError(err);
        recordProviderUsage('gemini', { ok: false, latencyMs, error: mapped.message });
        res.status(mapped.status).json({
          ok: false,
          providerId,
          latencyMs,
          error: mapped.message,
          snapshot: getPublicProvidersSnapshot(),
        });
      }
      return;
    }
    const result = await callOpenAiCompatibleProvider({
      providerId,
      systemPrompt: 'You are a connectivity test.',
      userPrompt: 'Reply with OK only.',
      maxTokens: 16,
      timeoutMs: 20000,
    });
    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        providerId,
        latencyMs: result.latencyMs,
        error: result.error,
        snapshot: getPublicProvidersSnapshot(),
      });
      return;
    }
    res.json({
      ok: true,
      providerId,
      latencyMs: result.latencyMs,
      model: result.model,
      message: `${def.name} (${result.model}) responded in ${result.latencyMs} ms.`,
      snapshot: getPublicProvidersSnapshot(),
    });
  });

  // Pack & download the entire Nice App Factory GitHub-ready repository ZIP
  app.get('/api/repo-zip', async (_req, res) => {
    try {
      const buf = await buildRepoZip();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${REPO_ZIP_NAME}"`);
      res.setHeader('Content-Length', String(buf.length));
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build repository ZIP.' });
    }
  });

  // GitHub OAuth 2.0 + Cloud APK Build (zero manual ZIP upload)
  const CLOUD_WORKFLOW_FILE = 'build-generated-apk.yml';
  const CLOUD_WORKFLOW_PATH = `.github/workflows/${CLOUD_WORKFLOW_FILE}`;
  const DEFAULT_BUILDS_REPO_NAME = 'nice-app-factory-builds';
  const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
  const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
  const GITHUB_SCOPE = 'repo workflow read:user';

  const BASE_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  const STATE_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  function isValidRepoName(repo: string): boolean {
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo);
  }

  function getServerEnvBuildConfig(): { token: string; repo: string } | null {
    const token = (process.env['GITHUB_TOKEN'] || '').trim();
    const repo = (process.env['GITHUB_REPO'] || '').trim();
    if (!token || !isValidRepoName(repo)) return null;
    return { token, repo };
  }

  function resolveBuildAuth(
    req: express.Request,
    requestedRepo?: string
  ): { token: string; repo: string | null; source: 'oauth' | 'env'; sid?: string } | null {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getGithubSession(sid);
    if (session) {
      const candidate = requestedRepo?.trim() || session.selectedRepo || null;
      return {
        token: session.accessToken,
        repo: candidate && isValidRepoName(candidate) ? candidate : null,
        source: 'oauth',
        sid,
      };
    }
    const envCfg = getServerEnvBuildConfig();
    if (envCfg) {
      return { token: envCfg.token, repo: envCfg.repo, source: 'env' };
    }
    return null;
  }

  async function autoResolveBuildRepo(
    auth: { token: string; repo: string | null; source: 'oauth' | 'env'; sid?: string }
  ): Promise<string | null> {
    if (auth.repo) return auth.repo;
    if (auth.source !== 'oauth') return null;
    try {
      const reposRes = await githubApiFetch(
        auth.token,
        '/user/repos?per_page=30&sort=updated&affiliation=owner,collaborator'
      );
      if (!reposRes.ok) return null;
      const reposJson = (await reposRes.json()) as Array<{
        full_name?: string;
        permissions?: { pull?: boolean; push?: boolean };
      }>;
      const valid = reposJson.filter((r) => typeof r.full_name === 'string' && isValidRepoName(r.full_name));
      const writable = valid.filter((r) => r.permissions?.push !== false);
      const pick =
        writable.find((r) => r.full_name!.toLowerCase().endsWith(`/${DEFAULT_BUILDS_REPO_NAME}`)) ||
        writable.find((r) => r.full_name!.toLowerCase().endsWith('/app-factory')) ||
        writable[0] ||
        valid[0];
      const chosen = pick?.full_name || null;
      if (chosen && auth.sid) {
        setGithubSessionRepo(auth.sid, chosen);
      }
      if (chosen) {
        auth.repo = chosen;
      }
      return chosen;
    } catch {
      return null;
    }
  }

  function readLocalWorkflowYaml(): string {
    const fullPath = path.join(ROOT_DIR, '.github', 'workflows', CLOUD_WORKFLOW_FILE);
    return fs.readFileSync(fullPath, 'utf-8');
  }

  function isSafeRelativeProjectPath(p: string): boolean {
    if (!p || p.length > 220) return false;
    if (p.startsWith('/') || p.includes('\\') || p.includes('\0')) return false;
    if (/[\r\n]/.test(p)) return false;
    if (p.startsWith('.github/') || p.startsWith('.git/') || p === '.git') return false;
    const segments = p.split('/');
    return segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
  }

  async function githubApiFetch(token: string, apiPath: string, init?: RequestInit) {
    return fetch(`https://api.github.com${apiPath}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Nice-App-Factory-Cloud-Build',
        ...(init?.headers || {}),
      },
    });
  }

  // 1. OAuth popup URL endpoint (returns GitHub authorize URL directly)
  app.get('/api/auth/url', (req, res) => {
    const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
    if (!clientId) {
      res.status(503).json({
        error:
          'GITHUB_CLIENT_ID is not configured in Settings > Secrets yet.',
      });
      return;
    }
    const nativeClient = req.query['platform'] === 'native';
    const { state, nonce } = createOAuthState(nativeClient);
    if (!nativeClient) {
      res.cookie(STATE_COOKIE_NAME, nonce, {
        ...STATE_COOKIE_BASE,
        maxAge: 10 * 60 * 1000,
      });
    }
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri('/auth/callback'),
      response_type: 'code',
      scope: GITHUB_SCOPE,
      state,
    });
    res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
  });

  // 2. OAuth callback handler (with and without trailing slash)
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;
    const nativeClient = isNativeOAuthState(state);

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    if (error || !code || !consumeOAuthState(state, stateNonce, nativeClient)) {
      const message = error || 'Invalid or expired OAuth state';
      if (nativeClient) {
        res.redirect(302, `com.niceappfactory.studio://oauth/callback?error=${encodeURIComponent(message)}`);
      } else {
        res.status(400).type('html').send(renderOAuthCallbackHtml(false, message));
      }
      return;
    }

    try {
      const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
      const clientSecret = (process.env['GITHUB_CLIENT_SECRET'] || '').trim();
      if (!clientId || !clientSecret) {
        throw new Error('GitHub OAuth secrets are not configured.');
      }

      const tokenResp = await fetch(GITHUB_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: getRedirectUri('/auth/callback'),
        }),
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
      }

      const userResp = await githubApiFetch(tokenData.access_token, '/user');
      if (!userResp.ok) {
        throw new Error('Could not verify GitHub user profile.');
      }
      const userData = (await userResp.json()) as { login?: string; avatar_url?: string };
      const login = userData.login || 'github-user';

      if (nativeClient) {
        const ticket = createNativeOAuthTicket({
          accessToken: tokenData.access_token,
          login,
          avatarUrl: userData.avatar_url || '',
        });
        res.redirect(302, `com.niceappfactory.studio://oauth/callback?ticket=${encodeURIComponent(ticket)}`);
        return;
      }
      const sessionId = crypto.randomBytes(32).toString('hex');
      const sealedCookie = saveGithubSession(sessionId, {
        accessToken: tokenData.access_token,
        login,
        avatarUrl: userData.avatar_url || '',
        selectedRepo: null,
      });
      res.cookie(SESSION_COOKIE_NAME, sealedCookie, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('GitHub OAuth callback error:', err);
      const message = 'GitHub sign-in failed. Please try again.';
      if (nativeClient) {
        res.redirect(302, `com.niceappfactory.studio://oauth/callback?error=${encodeURIComponent(message)}`);
      } else {
        // Never return 502/503/504 from /auth/callback (Nginx intercepts with warmup.html)
        res.status(500).type('html').send(renderOAuthCallbackHtml(false, message));
      }
    }
  });

  // Native Android OAuth handoff: exchange a short-lived, single-use ticket inside the WebView.
  app.post('/api/auth/native-exchange', (req, res) => {
    const ticket = typeof req.body?.ticket === 'string' ? req.body.ticket : '';
    const nativeSession = consumeNativeOAuthTicket(ticket);
    if (!nativeSession) {
      res.status(401).json({ error: 'GitHub sign-in ticket expired or was already used. Please connect again.' });
      return;
    }
    const sessionId = crypto.randomBytes(32).toString('hex');
    const sealedCookie = saveGithubSession(sessionId, nativeSession);
    res.cookie(SESSION_COOKIE_NAME, sealedCookie, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json({ ok: true, user: { login: nativeSession.login, avatarUrl: nativeSession.avatarUrl } });
  });

  // 2b. GitHub OAuth Device Flow (opens official github.com/login/device in Chrome; avoids redirect callback URL warnings)
  app.post('/api/auth/device/start', async (req, res) => {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
    if (!clientId) {
      res.status(503).json({ error: 'GITHUB_CLIENT_ID is not configured on the backend server yet.' });
      return;
    }
    try {
      const codeResp = await fetch('https://github.com/login/device/code', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: clientId,
          scope: GITHUB_SCOPE,
        }),
      });
      const data = (await codeResp.json().catch(() => ({}))) as {
        device_code?: string;
        user_code?: string;
        verification_uri?: string;
        expires_in?: number;
        interval?: number;
        error?: string;
        error_description?: string;
      };
      if (!codeResp.ok || !data.device_code || !data.user_code) {
        const msg =
          data.error === 'device_flow_disabled'
            ? 'Enable "Device Flow" in your GitHub OAuth App settings (github.com/settings/developers) to sign in with a code.'
            : data.error_description || data.error || 'Could not start GitHub Device Flow.';
        res.status(codeResp.ok ? 400 : codeResp.status).json({ error: msg, code: data.error || 'device_flow_error' });
        return;
      }
      const interval = Math.max(5, Math.min(30, Number(data.interval) || 5));
      const expiresIn = Math.max(60, Math.min(1800, Number(data.expires_in) || 900));
      const flowId = createDeviceFlow(data.device_code, expiresIn, interval);
      const verificationUri =
        data.verification_uri && data.verification_uri.startsWith('https://github.com/')
          ? data.verification_uri
          : 'https://github.com/login/device';
      res.json({
        ok: true,
        flowId,
        userCode: data.user_code,
        verificationUri,
        expiresIn,
        interval,
      });
    } catch (err) {
      console.error('GitHub device flow start error:', err);
      res.status(502).json({ error: 'Could not reach GitHub to generate a sign-in code.' });
    }
  });

  app.post('/api/auth/device/poll', async (req, res) => {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
    const entry = getDeviceFlow(flowId);
    if (!entry) {
      res.status(410).json({ status: 'expired', error: 'Sign-in code expired. Request a new code.' });
      return;
    }
    const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
    if (!clientId) {
      deleteDeviceFlow(flowId);
      res.status(503).json({ status: 'error', error: 'GITHUB_CLIENT_ID is not configured on the backend server.' });
      return;
    }
    try {
      const tokenResp = await fetch(GITHUB_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          client_id: clientId,
          device_code: entry.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      });
      const tokenData = (await tokenResp.json().catch(() => ({}))) as {
        access_token?: string;
        error?: string;
        error_description?: string;
        interval?: number;
      };
      if (tokenData.access_token) {
        deleteDeviceFlow(flowId);
        const userResp = await githubApiFetch(tokenData.access_token, '/user');
        if (!userResp.ok) {
          res.status(502).json({ status: 'error', error: 'Could not verify GitHub user profile.' });
          return;
        }
        const userData = (await userResp.json()) as { login?: string; avatar_url?: string };
        const login = userData.login || 'github-user';
        const sessionId = crypto.randomBytes(32).toString('hex');
        const sealedCookie = saveGithubSession(sessionId, {
          accessToken: tokenData.access_token,
          login,
          avatarUrl: userData.avatar_url || '',
          selectedRepo: null,
        });
        res.cookie(SESSION_COOKIE_NAME, sealedCookie, {
          ...BASE_COOKIE_OPTIONS,
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });
        res.json({ ok: true, status: 'connected', user: { login, avatarUrl: userData.avatar_url || '' } });
        return;
      }

      if (tokenData.error === 'authorization_pending') {
        res.json({ ok: true, status: 'pending', interval: entry.intervalSec });
        return;
      }
      if (tokenData.error === 'slow_down') {
        const nextInterval = Math.max(entry.intervalSec + 5, Number(tokenData.interval) || 10);
        updateDeviceFlowInterval(flowId, nextInterval);
        res.json({ ok: true, status: 'pending', interval: nextInterval });
        return;
      }
      if (tokenData.error === 'expired_token') {
        deleteDeviceFlow(flowId);
        res.status(410).json({ status: 'expired', error: 'Sign-in code expired. Request a new code.' });
        return;
      }
      if (tokenData.error === 'access_denied') {
        deleteDeviceFlow(flowId);
        res.status(403).json({ status: 'denied', error: 'GitHub sign-in was cancelled or denied.' });
        return;
      }

      deleteDeviceFlow(flowId);
      res.status(400).json({
        status: 'error',
        error: tokenData.error_description || tokenData.error || 'GitHub Device Flow failed.',
      });
    } catch (err) {
      console.error('GitHub device flow poll error:', err);
      res.status(502).json({ status: 'error', error: 'Network error while verifying GitHub sign-in.' });
    }
  });

  app.post('/api/auth/device/cancel', (req, res) => {
    if (req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
    deleteDeviceFlow(flowId);
    res.json({ ok: true });
  });

  app.get('/api/auth/status', (req, res) => {
    const oauthConfigured = Boolean(
      (process.env['GITHUB_CLIENT_ID'] || '').trim() &&
        (process.env['GITHUB_CLIENT_SECRET'] || '').trim()
    );
    const envCfg = getServerEnvBuildConfig();
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getGithubSession(sid);

    res.json({
      oauthConfigured,
      serverSecretConfigured: Boolean(envCfg),
      connected: Boolean(session),
      user: session ? { login: session.login, avatarUrl: session.avatarUrl } : null,
      defaultRepo: session?.selectedRepo || envCfg?.repo || null,
      callbackUrl: getRedirectUri('/auth/callback'),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteGithubSession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  app.get('/api/cloud-build/config', (req, res) => {
    const auth = resolveBuildAuth(req);
    const oauthConfigured = Boolean(
      (process.env['GITHUB_CLIENT_ID'] || '').trim() &&
        (process.env['GITHUB_CLIENT_SECRET'] || '').trim()
    );
    res.json({
      configured: Boolean(auth && auth.repo),
      connected: Boolean(auth),
      authSource: auth?.source || null,
      oauthConfigured,
      repo: auth?.repo || null,
      workflowFile: CLOUD_WORKFLOW_FILE,
    });
  });

  app.get('/api/cloud-build/repos', async (req, res) => {
    const auth = resolveBuildAuth(req);
    if (!auth) {
      res.status(401).json({ error: 'Connect your GitHub account first.' });
      return;
    }
    try {
      const reposRes = await githubApiFetch(
        auth.token,
        '/user/repos?per_page=50&sort=updated&affiliation=owner,collaborator'
      );
      if (!reposRes.ok) {
        res.status(502).json({ error: `Could not list GitHub repositories (${reposRes.status}).` });
        return;
      }
      const reposJson = (await reposRes.json()) as Array<{
        full_name: string;
        private: boolean;
        default_branch: string;
        permissions?: { push?: boolean };
      }>;
      const repos = reposJson
        .filter((r) => r.permissions?.push !== false)
        .map((r) => ({
          fullName: r.full_name,
          isPrivate: Boolean(r.private),
          defaultBranch: r.default_branch || 'main',
        }));
      let selectedRepo = auth.repo;
      if (!selectedRepo && repos.length > 0) {
        const preferred =
          repos.find((r) => r.fullName.toLowerCase().endsWith(`/${DEFAULT_BUILDS_REPO_NAME}`)) ||
          repos.find((r) => r.fullName.toLowerCase().endsWith('/app-factory')) ||
          repos[0];
        selectedRepo = preferred.fullName;
        if (auth.sid) setGithubSessionRepo(auth.sid, selectedRepo);
      }
      res.json({ repos, selectedRepo });
    } catch {
      res.status(502).json({ error: 'Failed reaching GitHub API.' });
    }
  });

  app.post('/api/cloud-build/select-repo', async (req, res) => {
    const auth = resolveBuildAuth(req);
    if (!auth) {
      res.status(401).json({ error: 'Connect your GitHub account first.' });
      return;
    }
    if (auth.source === 'oauth' && req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    const repo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
    if (!isValidRepoName(repo)) {
      res.status(400).json({ error: 'Invalid GitHub repository name (expected owner/repo).' });
      return;
    }
    try {
      const repoRes = await githubApiFetch(auth.token, `/repos/${repo}`);
      if (!repoRes.ok) {
        res.status(repoRes.status === 401 || repoRes.status === 403 || repoRes.status === 404 ? repoRes.status : 502).json({
          error:
            repoRes.status === 401
              ? 'GitHub token expired or revoked. Please reconnect GitHub.'
              : repoRes.status === 403
                ? 'GitHub denied access to this repository.'
                : `Repository "${repo}" not found or inaccessible (HTTP ${repoRes.status}).`,
        });
        return;
      }
      const repoJson = (await repoRes.json()) as {
        full_name?: string;
        default_branch?: string;
        permissions?: { pull?: boolean; push?: boolean };
      };
      const canonical = repoJson.full_name && isValidRepoName(repoJson.full_name) ? repoJson.full_name : repo;
      if (auth.sid) {
        const refreshed = setGithubSessionRepo(auth.sid, canonical);
        if (refreshed) {
          res.cookie(SESSION_COOKIE_NAME, refreshed, {
            ...BASE_COOKIE_OPTIONS,
            maxAge: 7 * 24 * 60 * 60 * 1000,
          });
        }
      }
      const canPull = repoJson.permissions?.pull !== false;
      const canPush = Boolean(repoJson.permissions?.push);
      res.json({
        ok: true,
        repo: canonical,
        defaultBranch: repoJson.default_branch || 'main',
        readAccess: canPull ? 'GRANTED' : 'DENIED',
        writeAccess: canPush ? 'GRANTED' : 'DENIED',
        actionsLogRead: canPull ? 'AVAILABLE' : 'UNAVAILABLE',
      });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API to verify repository.' });
    }
  });

  // Automatically create a dedicated build repository (and install workflow) so user never uploads ZIPs
  app.post('/api/cloud-build/ensure-repo', async (req, res) => {
    const auth = resolveBuildAuth(req);
    if (!auth) {
      res.status(401).json({ error: 'Connect your GitHub account first.' });
      return;
    }
    if (auth.source === 'oauth' && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }

    const requestedName =
      typeof req.body?.repoName === 'string' && req.body.repoName.trim()
        ? req.body.repoName.trim()
        : DEFAULT_BUILDS_REPO_NAME;
    const safeRepoName = requestedName
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || DEFAULT_BUILDS_REPO_NAME;

    try {
      const meRes = await githubApiFetch(auth.token, '/user');
      if (!meRes.ok) {
        res.status(401).json({ error: 'GitHub session expired. Please reconnect GitHub.' });
        return;
      }
      const me = (await meRes.json()) as { login: string };
      const fullName = `${me.login}/${safeRepoName}`;

      const checkRes = await githubApiFetch(auth.token, `/repos/${fullName}`);
      if (checkRes.status === 404) {
        const createRes = await githubApiFetch(auth.token, '/user/repos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: safeRepoName,
            description: 'Automated Android APK builds powered by Nice App Factory',
            private: true,
            auto_init: true,
          }),
        });
        if (!createRes.ok) {
          const errJson = (await createRes.json().catch(() => null)) as { message?: string } | null;
          res.status(502).json({
            error: errJson?.message || `Could not create GitHub repo (${createRes.status}).`,
          });
          return;
        }
      } else if (!checkRes.ok) {
        res.status(502).json({ error: `Could not verify repository (${checkRes.status}).` });
        return;
      }

      if (auth.sid) {
        const refreshed = setGithubSessionRepo(auth.sid, fullName);
        if (refreshed) {
          res.cookie(SESSION_COOKIE_NAME, refreshed, {
            ...BASE_COOKIE_OPTIONS,
            maxAge: 7 * 24 * 60 * 60 * 1000,
          });
        }
      }

      res.json({ ok: true, repo: fullName });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API.' });
    }
  });

  app.post('/api/cloud-build/start', async (req, res) => {
    const requestedRepo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : undefined;
    const auth = resolveBuildAuth(req, requestedRepo);
    if (!auth) {
      res.status(401).json({
        configured: false,
        error: 'Connect your GitHub account first to build and download real APKs here.',
      });
      return;
    }
    if (auth.source === 'oauth' && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }

    const rawName = typeof req.body?.appName === 'string' ? req.body.appName.trim() : '';
    const rawSlug = typeof req.body?.projectSlug === 'string' ? req.body.projectSlug.trim().toLowerCase() : '';
    const safeSlug = rawSlug.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
    const targetSdkNum = Number(req.body?.targetSdk);
    const targetSdk =
      Number.isInteger(targetSdkNum) && targetSdkNum >= 24 && targetSdkNum <= 36 ? targetSdkNum : 35;
    const rawFiles = Array.isArray(req.body?.files) ? req.body.files : [];

    if (!safeSlug || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(safeSlug)) {
      res.status(400).json({ error: 'Invalid project slug.' });
      return;
    }
    if (rawFiles.length === 0 || rawFiles.length > 120) {
      res.status(400).json({ error: 'Generated project must contain between 1 and 120 files.' });
      return;
    }

    const files: { path: string; content: string }[] = [];
    for (const item of rawFiles) {
      const fPath = typeof item?.path === 'string' ? item.path.trim() : '';
      const fContent = typeof item?.content === 'string' ? item.content : null;
      if (!fPath || fContent === null) continue;
      if (fPath.startsWith('.github/')) continue;
      if (!isSafeRelativeProjectPath(fPath)) {
        res.status(400).json({ error: `Rejected unsafe file path: ${fPath.slice(0, 80)}` });
        return;
      }
      files.push({ path: fPath, content: fContent });
    }
    if (!files.some((f) => f.path === 'build.gradle.kts' || f.path === 'build.gradle')) {
      res.status(400).json({ error: 'Project is missing build.gradle.kts or build.gradle.' });
      return;
    }

    const artifactLabel =
      (rawName || safeSlug)
        .replace(/[^a-zA-Z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || safeSlug;
    const projectPath = `generated-apps/${safeSlug}`;

    try {
      // Auto-resolve or create the dedicated build repo for connected OAuth users
      let targetRepo = auth.repo;
      if (!targetRepo && auth.source === 'oauth') {
        const meRes = await githubApiFetch(auth.token, '/user');
        if (!meRes.ok) {
          res.status(401).json({ error: 'GitHub session expired. Please reconnect GitHub.' });
          return;
        }
        const me = (await meRes.json()) as { login: string };
        targetRepo = `${me.login}/${DEFAULT_BUILDS_REPO_NAME}`;
        const checkRes = await githubApiFetch(auth.token, `/repos/${targetRepo}`);
        if (checkRes.status === 404) {
          const createRes = await githubApiFetch(auth.token, '/user/repos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: DEFAULT_BUILDS_REPO_NAME,
              description: 'Automated Android APK builds powered by Nice App Factory',
              private: true,
              auto_init: true,
            }),
          });
          if (!createRes.ok) {
            res.status(502).json({ error: 'Could not auto-create build repository on GitHub.' });
            return;
          }
          // Brief wait for GitHub to finish initializing the default branch
          await new Promise((r) => setTimeout(r, 1500));
        }
      }

      if (!targetRepo || !isValidRepoName(targetRepo)) {
        res.status(400).json({ error: 'Please select or create a valid GitHub repository.' });
        return;
      }

      if (auth.sid) {
        const refreshed = setGithubSessionRepo(auth.sid, targetRepo);
        if (refreshed) {
          res.cookie(SESSION_COOKIE_NAME, refreshed, {
            ...BASE_COOKIE_OPTIONS,
            maxAge: 7 * 24 * 60 * 60 * 1000,
          });
        }
      }

      // 1. Resolve default branch and HEAD commit
      const readGithubErr = async (resp: Response, fallback: string) => {
        const body = (await resp.json().catch(() => null)) as { message?: string } | null;
        return body?.message ? `${fallback} (${resp.status}: ${body.message})` : `${fallback} (${resp.status})`;
      };

      const repoRes = await githubApiFetch(auth.token, `/repos/${targetRepo}`);
      if (!repoRes.ok) {
        const msg =
          repoRes.status === 401 || repoRes.status === 403
            ? await readGithubErr(repoRes, 'GitHub authorization was rejected or lacks repo/workflow permissions')
            : await readGithubErr(repoRes, `Could not access GitHub repository "${targetRepo}"`);
        res.status(repoRes.status >= 400 && repoRes.status < 500 ? 403 : 502).json({ error: msg });
        return;
      }
      const repoMeta = (await repoRes.json()) as { default_branch?: string };
      const defaultBranch = repoMeta.default_branch || 'main';

      let refRes = await githubApiFetch(
        auth.token,
        `/repos/${targetRepo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
      );
      if (refRes.status === 404 || refRes.status === 409) {
        // Empty repository with no initial commit — bootstrap README.md first.
        const initRes = await githubApiFetch(auth.token, `/repos/${targetRepo}/contents/README.md`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: 'Initialize repository for Nice App Factory APK builds',
            content: Buffer.from(`# ${targetRepo}\n\nAutomated Android APK builds powered by Nice App Factory.\n`).toString('base64'),
          }),
        });
        if (!initRes.ok) {
          res.status(502).json({
            error: await readGithubErr(initRes, `Repository "${targetRepo}" has no commits and could not be initialized`),
          });
          return;
        }
        refRes = await githubApiFetch(
          auth.token,
          `/repos/${targetRepo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
        );
      }
      if (!refRes.ok) {
        res.status(502).json({
          error: await readGithubErr(refRes, `Could not read branch "${defaultBranch}" on ${targetRepo}`),
        });
        return;
      }
      const refData = (await refRes.json()) as { object: { sha: string } };
      const baseCommitSha = refData.object.sha;

      const commitMetaRes = await githubApiFetch(
        auth.token,
        `/repos/${targetRepo}/git/commits/${baseCommitSha}`
      );
      if (!commitMetaRes.ok) {
        res.status(502).json({ error: await readGithubErr(commitMetaRes, 'Could not read base commit tree') });
        return;
      }
      const commitMeta = (await commitMetaRes.json()) as { tree: { sha: string } };

      // 2. Upload generated project files + automatically include build-generated-apk.yml workflow
      let workflowYaml: string;
      try {
        workflowYaml = readLocalWorkflowYaml();
      } catch {
        res.status(500).json({
          error: `Server is missing workflow template ${CLOUD_WORKFLOW_PATH}. Redeploy backend with .github/workflows/${CLOUD_WORKFLOW_FILE}.`,
        });
        return;
      }

      const filesToCommit = [
        ...files.map((f) => ({ repoPath: `${projectPath}/${f.path}`, content: f.content })),
        { repoPath: CLOUD_WORKFLOW_PATH, content: workflowYaml },
      ];

      const treeEntries: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = [];
      const batchSize = 5;
      for (let i = 0; i < filesToCommit.length; i += batchSize) {
        const batch = filesToCommit.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (file) => {
            const blobRes = await githubApiFetch(auth.token, `/repos/${targetRepo}/git/blobs`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ content: file.content, encoding: 'utf-8' }),
            });
            if (!blobRes.ok) {
              const errMsg = await readGithubErr(blobRes, `Failed uploading ${file.repoPath} to GitHub`);
              return { ok: false as const, error: errMsg };
            }
            const blobData = (await blobRes.json()) as { sha: string };
            return {
              ok: true as const,
              entry: {
                path: file.repoPath,
                mode: '100644' as const,
                type: 'blob' as const,
                sha: blobData.sha,
              },
            };
          })
        );
        const failed = batchResults.find((r) => !r.ok);
        if (failed && !failed.ok) {
          res.status(502).json({ error: failed.error });
          return;
        }
        for (const r of batchResults) {
          if (r.ok) treeEntries.push(r.entry);
        }
      }

      // 3. Create tree, commit, and update branch ref atomically
      const treeRes = await githubApiFetch(auth.token, `/repos/${targetRepo}/git/trees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_tree: commitMeta.tree.sha,
          tree: treeEntries,
        }),
      });
      if (!treeRes.ok) {
        res.status(502).json({ error: await readGithubErr(treeRes, 'Failed creating GitHub commit tree') });
        return;
      }
      const treeData = (await treeRes.json()) as { sha: string };

      const newCommitRes = await githubApiFetch(auth.token, `/repos/${targetRepo}/git/commits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Build Android APK for ${rawName || safeSlug} (${safeSlug})`,
          tree: treeData.sha,
          parents: [baseCommitSha],
        }),
      });
      if (!newCommitRes.ok) {
        res.status(502).json({ error: await readGithubErr(newCommitRes, 'Failed creating GitHub commit') });
        return;
      }
      const newCommit = (await newCommitRes.json()) as { sha: string };

      const updateRefRes = await githubApiFetch(
        auth.token,
        `/repos/${targetRepo}/git/refs/heads/${encodeURIComponent(defaultBranch)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sha: newCommit.sha }),
        }
      );
      if (!updateRefRes.ok) {
        res.status(502).json({ error: await readGithubErr(updateRefRes, 'Failed updating branch ref on GitHub') });
        return;
      }

      // 4. Trigger GitHub Actions APK compiler workflow (retry once if GitHub is indexing the new workflow file)
      const dispatchBody = JSON.stringify({
        ref: defaultBranch,
        inputs: {
          project_path: projectPath,
          app_name: artifactLabel,
          target_sdk: String(targetSdk),
        },
      });
      let dispatchRes = await githubApiFetch(
        auth.token,
        `/repos/${targetRepo}/actions/workflows/${CLOUD_WORKFLOW_FILE}/dispatches`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: dispatchBody,
        }
      );
      if (dispatchRes.status === 404 || dispatchRes.status === 422) {
        await new Promise((r) => setTimeout(r, 2500));
        dispatchRes = await githubApiFetch(
          auth.token,
          `/repos/${targetRepo}/actions/workflows/${CLOUD_WORKFLOW_FILE}/dispatches`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: dispatchBody,
          }
        );
      }
      if (!dispatchRes.ok) {
        const dispatchErr = await readGithubErr(
          dispatchRes,
          `Committed ${files.length} files to ${targetRepo} (${newCommit.sha.slice(0, 7)}), but could not trigger workflow`
        );
        res.status(502).json({
          error: `${dispatchErr}. Ensure GitHub Actions is enabled and OAuth has "workflow" scope.`,
          repo: targetRepo,
          commitSha: newCommit.sha,
          projectPath,
          uploadedFilesCount: files.length,
          actionsUrl: `https://github.com/${targetRepo}/actions`,
        });
        return;
      }

      res.json({
        ok: true,
        repo: targetRepo,
        branch: defaultBranch,
        projectPath,
        commitSha: newCommit.sha,
        uploadedFilesCount: files.length,
        artifactLabel,
        actionsUrl: `https://github.com/${targetRepo}/actions/workflows/${CLOUD_WORKFLOW_FILE}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      res.status(502).json({ error: `Could not reach GitHub API to start APK build: ${msg}` });
    }
  });

  app.get('/api/cloud-build/status', async (req, res) => {
    const requestedRepo = typeof req.query['repo'] === 'string' ? req.query['repo'].trim() : undefined;
    const auth = resolveBuildAuth(req, requestedRepo);
    if (!auth) {
      res.json({ configured: false, runs: [] });
      return;
    }
    const targetRepo = auth.repo || (await autoResolveBuildRepo(auth));
    if (!targetRepo) {
      res.json({ configured: false, runs: [] });
      return;
    }
    auth.repo = targetRepo;
    try {
      const runsRes = await githubApiFetch(
        auth.token,
        `/repos/${auth.repo}/actions/workflows/${CLOUD_WORKFLOW_FILE}/runs?per_page=5`
      );
      if (!runsRes.ok) {
        if (runsRes.status === 404) {
          res.json({ configured: true, repo: auth.repo, runs: [] });
          return;
        }
        res.status(502).json({ error: `Could not fetch workflow status (${runsRes.status}).` });
        return;
      }
      const runsJson = (await runsRes.json()) as {
        workflow_runs?: Array<{
          id: number;
          status: string;
          conclusion: string | null;
          html_url: string;
          created_at: string;
          updated_at: string;
          display_title?: string;
          head_sha?: string;
        }>;
      };
      const runs = await Promise.all(
        (runsJson.workflow_runs || []).map(async (run) => {
          let artifacts: Array<{ id: number; name: string; sizeInBytes: number; expired: boolean }> = [];
          if (run.conclusion === 'success') {
            const artRes = await githubApiFetch(
              auth.token,
              `/repos/${auth.repo}/actions/runs/${run.id}/artifacts`
            );
            if (artRes.ok) {
              const artJson = (await artRes.json()) as {
                artifacts?: Array<{
                  id: number;
                  name: string;
                  size_in_bytes: number;
                  expired: boolean;
                }>;
              };
              artifacts = (artJson.artifacts || [])
                .filter((a) => !a.expired)
                .map((a) => ({
                  id: a.id,
                  name: a.name,
                  sizeInBytes: a.size_in_bytes,
                  expired: a.expired,
                }));
            }
          }
          return {
            id: run.id,
            status: run.status,
            conclusion: run.conclusion,
            htmlUrl: run.html_url,
            createdAt: run.created_at,
            updatedAt: run.updated_at,
            title: run.display_title || 'Android APK Build',
            commitSha: run.head_sha || '',
            artifacts,
          };
        })
      );
      res.json({ configured: true, repo: auth.repo, runs });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API to check APK build status.' });
    }
  });

  app.get('/api/cloud-build/artifact/:artifactId', async (req, res) => {
    const requestedRepo = typeof req.query['repo'] === 'string' ? req.query['repo'].trim() : undefined;
    const auth = resolveBuildAuth(req, requestedRepo);
    if (!auth || !auth.repo) {
      res.status(401).json({ error: 'Connect your GitHub account first.' });
      return;
    }
    const artifactId = String(req.params.artifactId || '');
    if (!/^\d+$/.test(artifactId)) {
      res.status(400).json({ error: 'Invalid artifact ID.' });
      return;
    }
    try {
      const metaRes = await githubApiFetch(
        auth.token,
        `/repos/${auth.repo}/actions/artifacts/${artifactId}`
      );
      const meta = metaRes.ok ? ((await metaRes.json()) as { name?: string }) : null;
      const safeName = (meta?.name || `android-app-${artifactId}`).replace(/[^a-zA-Z0-9._-]+/g, '-');

      const zipRes = await githubApiFetch(
        auth.token,
        `/repos/${auth.repo}/actions/artifacts/${artifactId}/zip`
      );
      if (!zipRes.ok) {
        res.status(zipRes.status === 404 ? 404 : 502).json({
          error: 'Could not download APK artifact from GitHub Actions.',
        });
        return;
      }
      const arr = await zipRes.arrayBuffer();
      const buf = Buffer.from(arr);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.zip"`);
      res.setHeader('Content-Length', String(buf.length));
      res.send(buf);
    } catch {
      res.status(502).json({ error: 'Failed streaming APK artifact from GitHub.' });
    }
  });

  // Fetch real GitHub Actions job logs for a workflow run (no fake logs).
  app.get('/api/cloud-build/run/:runId/logs', async (req, res) => {
    const requestedRepo = typeof req.query['repo'] === 'string' ? req.query['repo'].trim() : undefined;
    const auth = resolveBuildAuth(req, requestedRepo);
    if (!auth || !auth.repo) {
      res.status(401).json({
        error: 'GitHub authorization missing. Connect your GitHub account in Settings with minimum repo/actions read permissions to fetch CI build logs.',
        missingPermission: 'GitHub OAuth (repo / actions:read)',
      });
      return;
    }
    const runId = String(req.params.runId || '');
    if (!/^\d+$/.test(runId)) {
      res.status(400).json({ error: 'Invalid workflow run ID.' });
      return;
    }
    try {
      const jobsRes = await githubApiFetch(auth.token, `/repos/${auth.repo}/actions/runs/${runId}/jobs?per_page=20`);
      if (!jobsRes.ok) {
        res.status(jobsRes.status === 403 || jobsRes.status === 404 ? jobsRes.status : 502).json({
          error:
            jobsRes.status === 403
              ? 'GitHub token lacks permission to read Actions job logs (actions:read / repo scope required).'
              : `Could not list jobs for workflow run ${runId} (HTTP ${jobsRes.status}).`,
        });
        return;
      }
      const jobsJson = (await jobsRes.json()) as {
        jobs?: Array<{ id: number; name: string; status: string; conclusion: string | null }>;
      };
      const jobs = jobsJson.jobs || [];
      if (jobs.length === 0) {
        res.status(404).json({ error: `No jobs found for workflow run ${runId}.` });
        return;
      }
      const targetJob = jobs.find((j) => j.conclusion === 'failure') || jobs[0];
      const logsRes = await githubApiFetch(auth.token, `/repos/${auth.repo}/actions/jobs/${targetJob.id}/logs`);
      if (!logsRes.ok) {
        res.status(logsRes.status === 403 || logsRes.status === 404 ? logsRes.status : 502).json({
          error:
            logsRes.status === 403
              ? 'GitHub denied access to job logs. Re-authorize GitHub with Actions read permission.'
              : `Could not download logs for job "${targetJob.name}" (HTTP ${logsRes.status}).`,
        });
        return;
      }
      const fullLog = await logsRes.text();
      const maxChars = 60000;
      const truncated = fullLog.length > maxChars;
      const logTail = truncated ? fullLog.slice(-maxChars) : fullLog;
      res.json({
        ok: true,
        repo: auth.repo,
        runId,
        jobId: targetJob.id,
        jobName: targetJob.name,
        conclusion: targetJob.conclusion,
        truncated,
        totalLength: fullLog.length,
        log: logTail,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API to download workflow logs.' });
    }
  });

  // Read-only sanitized backend diagnostics summary (never exposes secrets, cookies, or auth headers).
  const recentServerErrors: Array<{ timestamp: string; status: number; method: string; path: string; note: string }> = [];
  app.use((req, res, next) => {
    res.on('finish', () => {
      if (res.statusCode >= 400 && req.path.startsWith('/api/')) {
        recentServerErrors.unshift({
          timestamp: new Date().toISOString(),
          status: res.statusCode,
          method: req.method,
          path: req.path.slice(0, 120),
          note: `HTTP ${res.statusCode} on ${req.method} ${req.path.slice(0, 80)}`,
        });
        if (recentServerErrors.length > 80) recentServerErrors.length = 80;
      }
    });
    next();
  });

  app.get('/api/diagnostics/logs', (_req, res) => {
    res.json({
      ok: true,
      count: recentServerErrors.length,
      entries: recentServerErrors.slice(0, 40),
      log:
        recentServerErrors.length === 0
          ? 'No HTTP >= 400 backend API errors recorded since server startup.'
          : recentServerErrors
              .slice(0, 40)
              .map((e) => `[${e.timestamp}] ${e.method} ${e.path} -> HTTP ${e.status}`)
              .join('\n'),
    });
  });

  // Helper to encode repository paths without encoding directory separators.
  const encodeRepoPath = (p: string): string =>
    p.split('/').map((seg) => encodeURIComponent(seg)).join('/');

  const isSafeBranchName = (b: string): boolean =>
    /^[A-Za-z0-9._/-]{1,80}$/.test(b) && !b.includes('..') && !b.startsWith('/');

  // Inspect actual authorized GitHub repository read/write/Actions permissions.
  app.get('/api/github/permissions', async (req, res) => {
    const requestedRepo = typeof req.query['repo'] === 'string' ? req.query['repo'].trim() : undefined;
    const auth = resolveBuildAuth(req, requestedRepo);
    if (!auth) {
      res.json({
        connected: false,
        repo: null,
        readAccess: 'DENIED',
        writeAccess: 'DENIED',
        actionsLogRead: 'UNAVAILABLE',
        missingPermissions: [
          'GitHub OAuth connection missing. Connect your GitHub account in Settings with minimum repo access.',
        ],
      });
      return;
    }
    if (!auth.repo) {
      await autoResolveBuildRepo(auth);
    }
    if (!auth.repo) {
      res.json({
        connected: true,
        repo: null,
        readAccess: 'DENIED',
        writeAccess: 'DENIED',
        actionsLogRead: 'UNAVAILABLE',
        missingPermissions: [
          'No authorized GitHub repository selected. Select a repository in the Repo dropdown above or create one.',
        ],
      });
      return;
    }
    try {
      const repoRes = await githubApiFetch(auth.token, `/repos/${auth.repo}`);
      if (!repoRes.ok) {
        res.json({
          connected: true,
          repo: auth.repo,
          readAccess: 'DENIED',
          writeAccess: 'DENIED',
          actionsLogRead: 'UNAVAILABLE',
          missingPermissions: [
            repoRes.status === 401
              ? 'GitHub token expired or revoked. Re-connect GitHub OAuth in Settings.'
              : repoRes.status === 403
                ? 'GitHub denied access to this repository. Grant repository access in OAuth settings.'
                : `Repository "${auth.repo}" not found or inaccessible (HTTP ${repoRes.status}).`,
          ],
        });
        return;
      }
      const repoJson = (await repoRes.json()) as {
        default_branch?: string;
        permissions?: { pull?: boolean; push?: boolean };
      };
      const canPull = repoJson.permissions?.pull !== false;
      const canPush = Boolean(repoJson.permissions?.push);
      const missingPermissions: string[] = [];
      if (!canPull) missingPermissions.push('GitHub repository READ permission (contents:read) is missing.');
      if (!canPush) missingPermissions.push('GitHub repository WRITE permission (contents:write / push) is missing.');
      res.json({
        connected: true,
        repo: auth.repo,
        defaultBranch: repoJson.default_branch || 'main',
        readAccess: canPull ? 'GRANTED' : 'DENIED',
        writeAccess: canPush ? 'GRANTED' : 'DENIED',
        actionsLogRead: canPull ? 'AVAILABLE' : 'UNAVAILABLE',
        missingPermissions,
      });
    } catch {
      res.status(502).json({
        connected: true,
        repo: auth.repo,
        readAccess: 'DENIED',
        writeAccess: 'DENIED',
        actionsLogRead: 'UNAVAILABLE',
        missingPermissions: ['Could not reach GitHub API to verify repository permissions.'],
      });
    }
  });

  // Read a single repository file and its SHA from an authorized GitHub repository.
  app.get('/api/github/file', async (req, res) => {
    const requestedRepo = typeof req.query['repo'] === 'string' ? req.query['repo'].trim() : undefined;
    const rawPath = typeof req.query['path'] === 'string' ? req.query['path'].trim() : '';
    const ref = typeof req.query['ref'] === 'string' ? req.query['ref'].trim() : '';

    const auth = resolveBuildAuth(req, requestedRepo);
    if (!auth) {
      res.status(401).json({
        error: 'GitHub repository READ access requires an authorized GitHub session.',
        missingPermission: 'GitHub OAuth (contents:read)',
      });
      return;
    }
    if (!auth.repo) {
      await autoResolveBuildRepo(auth);
    }
    if (!auth.repo) {
      res.status(401).json({
        error: 'GitHub repository READ access requires a selected repository.',
        missingPermission: 'GitHub repository selection',
      });
      return;
    }
    if (!isSafeRelativeProjectPath(rawPath)) {
      res.status(400).json({ error: 'Invalid or unsafe repository file path.' });
      return;
    }
    if (ref && !isSafeBranchName(ref)) {
      res.status(400).json({ error: 'Invalid git ref / branch name.' });
      return;
    }
    try {
      const qs = ref ? `?ref=${encodeURIComponent(ref)}` : '';
      const ghRes = await githubApiFetch(auth.token, `/repos/${auth.repo}/contents/${encodeRepoPath(rawPath)}${qs}`);
      if (!ghRes.ok) {
        res.status(ghRes.status === 401 || ghRes.status === 403 || ghRes.status === 404 ? ghRes.status : 502).json({
          error:
            ghRes.status === 401
              ? 'GitHub token expired or revoked. Re-connect GitHub in Settings.'
              : ghRes.status === 403
                ? 'GitHub denied read access to this file (contents:read required).'
                : `File "${rawPath}" not found in ${auth.repo} (HTTP ${ghRes.status}).`,
        });
        return;
      }
      const data = (await ghRes.json()) as {
        type?: string;
        path?: string;
        sha?: string;
        size?: number;
        encoding?: string;
        content?: string;
      };
      if (data.type !== 'file' || typeof data.content !== 'string') {
        res.status(400).json({ error: `Path "${rawPath}" is not a readable text file.` });
        return;
      }
      const decoded = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');
      res.json({
        ok: true,
        repo: auth.repo,
        path: data.path || rawPath,
        sha: data.sha || '',
        size: data.size ?? decoded.length,
        branch: ref || undefined,
        content: decoded,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API to read repository file.' });
    }
  });

  // Update or create a single repository file on an authorized branch, then re-read to verify commit content.
  app.put('/api/github/file', async (req, res) => {
    const requestedRepo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : undefined;
    const rawPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 180) : '';
    const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() : '';
    const expectedSha = typeof req.body?.expectedSha === 'string' ? req.body.expectedSha.trim() : '';
    const confirmWrite = req.body?.confirmWrite === true;

    if (!confirmWrite) {
      res.status(400).json({
        error: 'Explicit user confirmation (confirmWrite: true) is required before committing changes to GitHub.',
      });
      return;
    }
    const auth = resolveBuildAuth(req, requestedRepo);
    if (!auth) {
      res.status(401).json({
        error: 'GitHub repository WRITE access requires an authorized GitHub session.',
        missingPermission: 'GitHub OAuth (contents:write)',
      });
      return;
    }
    if (auth.source === 'oauth' && req.headers.origin && !isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    if (!auth.repo) {
      await autoResolveBuildRepo(auth);
    }
    if (!auth.repo) {
      res.status(401).json({
        error: 'GitHub repository WRITE access requires a selected repository.',
        missingPermission: 'GitHub repository selection',
      });
      return;
    }
    if (!isSafeRelativeProjectPath(rawPath)) {
      res.status(400).json({ error: 'Invalid or unsafe repository file path.' });
      return;
    }
    if (content === null || content.length > 256 * 1024) {
      res.status(400).json({ error: 'Valid file content (max 256 KB) is required.' });
      return;
    }
    if (branch && !isSafeBranchName(branch)) {
      res.status(400).json({ error: 'Invalid target branch name.' });
      return;
    }

    try {
      const payload: Record<string, string> = {
        message: message || `Update ${rawPath} via Nice App Factory`,
        content: Buffer.from(content, 'utf8').toString('base64'),
      };
      if (branch) payload.branch = branch;
      if (expectedSha) payload.sha = expectedSha;

      const putRes = await githubApiFetch(auth.token, `/repos/${auth.repo}/contents/${encodeRepoPath(rawPath)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!putRes.ok) {
        const errBody = await putRes.text().catch(() => '');
        res.status(putRes.status === 401 || putRes.status === 403 || putRes.status === 409 ? putRes.status : 502).json({
          error:
            putRes.status === 401
              ? 'GitHub token expired or revoked. Re-connect GitHub in Settings.'
              : putRes.status === 403
                ? 'GitHub denied write permission (contents:write / push required).'
                : putRes.status === 409
                  ? 'File SHA conflict — the file changed on GitHub since it was last read. Re-read before saving.'
                  : `GitHub commit failed (HTTP ${putRes.status}): ${errBody.slice(0, 160)}`,
        });
        return;
      }
      const putJson = (await putRes.json()) as {
        content?: { sha?: string; html_url?: string };
        commit?: { sha?: string; html_url?: string };
      };
      const commitSha = putJson.commit?.sha || '';
      const fileSha = putJson.content?.sha || '';

      // Immediately re-read the file at the committed SHA to verify contents persisted accurately.
      let verified = false;
      if (commitSha) {
        const verifyRes = await githubApiFetch(
          auth.token,
          `/repos/${auth.repo}/contents/${encodeRepoPath(rawPath)}?ref=${encodeURIComponent(commitSha)}`
        );
        if (verifyRes.ok) {
          const vJson = (await verifyRes.json()) as { content?: string };
          if (typeof vJson.content === 'string') {
            const readBack = Buffer.from(vJson.content.replace(/\n/g, ''), 'base64').toString('utf8');
            verified = readBack === content;
          }
        }
      }

      res.json({
        ok: true,
        repo: auth.repo,
        path: rawPath,
        branch: branch || undefined,
        commitSha,
        fileSha,
        verified,
        htmlUrl: putJson.commit?.html_url || putJson.content?.html_url || '',
      });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API to commit file update.' });
    }
  });

  // Strict parser accepting https://github.com/owner/repo, .../tree/branch/subpath, or owner/repo.
  function parseGitHubRepoUrl(
    rawInput: string,
    branchHint?: string,
    subPathHint?: string
  ): { owner: string; repo: string; branch?: string; subPath?: string } | null {
    const trimmed = (rawInput || '').trim();
    if (!trimmed) return null;

    let owner = '';
    let repo = '';
    let branch = branchHint?.trim() || undefined;
    let subPath = subPathHint?.trim().replace(/^\/+|\/+$/g, '') || undefined;

    if (/^https?:\/\//i.test(trimmed)) {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        return null;
      }
      if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') {
        return null;
      }
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length < 2) return null;
      owner = parts[0];
      repo = parts[1].replace(/\.git$/i, '');
      if ((parts[2] === 'tree' || parts[2] === 'blob') && parts.length >= 4) {
        if (!branch) branch = parts[3];
        if (!subPath && parts.length > 4) {
          subPath = parts.slice(4).join('/').replace(/^\/+|\/+$/g, '');
        }
      }
    } else {
      const cleaned = trimmed.replace(/^github\.com\//i, '').replace(/\.git$/i, '');
      const parts = cleaned.split('/').filter(Boolean);
      if (parts.length < 2) return null;
      owner = parts[0];
      repo = parts[1];
      if (!subPath && parts.length > 2) {
        subPath = parts.slice(2).join('/').replace(/^\/+|\/+$/g, '');
      }
    }

    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
      return null;
    }
    if (branch && !isSafeBranchName(branch)) return null;
    if (subPath) {
      if (subPath.includes('..') || subPath.includes('\\') || subPath.includes('\0') || subPath.length > 160) {
        return null;
      }
    }
    return { owner, repo, branch, subPath };
  }

  const githubImportRate = new Map<string, { count: number; resetAt: number }>();
  const IMPORT_ALLOWED_EXT = /\.(kt|java|xml|kts|gradle|properties|pro|md|txt|json)$/i;
  const IMPORT_SKIP_SEGMENTS = new Set(['.git', '.github', 'node_modules', 'build', '.gradle', '.idea', 'dist', 'captures']);

  async function githubPublicOrAuthedFetch(token: string | null, apiPath: string): Promise<Response> {
    if (token) {
      return githubApiFetch(token, apiPath);
    }
    return fetch(`https://api.github.com${apiPath}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Nice-App-Factory-Import',
      },
    });
  }

  // Import an existing Android project from a GitHub repo URL (or owner/repo + optional subfolder/branch).
  app.post('/api/github/import-repo', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cur = githubImportRate.get(ip);
    if (cur && cur.resetAt > now && cur.count >= 10) {
      res.status(429).json({ error: 'Too many GitHub imports. Please wait a few minutes and try again.' });
      return;
    }
    const win = cur && cur.resetAt > now ? cur : { count: 0, resetAt: now + 10 * 60 * 1000 };
    win.count += 1;
    githubImportRate.set(ip, win);

    const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
    const branchHint = typeof req.body?.branch === 'string' ? req.body.branch : undefined;
    const subPathHint = typeof req.body?.subPath === 'string' ? req.body.subPath : undefined;

    const target = parseGitHubRepoUrl(rawUrl, branchHint, subPathHint);
    if (!target) {
      res.status(400).json({
        error: 'Enter a valid GitHub repository URL (e.g. https://github.com/owner/repo or owner/repo).',
      });
      return;
    }

    const fullRepo = `${target.owner}/${target.repo}`;
    const auth = resolveBuildAuth(req, fullRepo);
    const token = auth?.token || null;

    try {
      const repoRes = await githubPublicOrAuthedFetch(token, `/repos/${fullRepo}`);
      if (!repoRes.ok) {
        if (repoRes.status === 404) {
          res.status(404).json({
            error: token
              ? `Repository "${fullRepo}" not found or your GitHub account lacks access.`
              : `Repository "${fullRepo}" not found or is private. Connect GitHub first to import private repos.`,
          });
          return;
        }
        res.status(repoRes.status === 401 || repoRes.status === 403 ? repoRes.status : 502).json({
          error:
            repoRes.status === 401
              ? 'GitHub session expired. Re-connect GitHub and try again.'
              : repoRes.status === 403
                ? 'GitHub denied access or rate limit reached. Connect GitHub and try again.'
                : `Could not read repository metadata (HTTP ${repoRes.status}).`,
        });
        return;
      }

      const repoJson = (await repoRes.json()) as {
        full_name?: string;
        default_branch?: string;
        description?: string | null;
        private?: boolean;
      };
      const resolvedBranch = target.branch || repoJson.default_branch || 'main';
      const prefix = target.subPath ? `${target.subPath}/` : '';

      const treeRes = await githubPublicOrAuthedFetch(
        token,
        `/repos/${fullRepo}/git/trees/${encodeURIComponent(resolvedBranch)}?recursive=1`
      );
      if (!treeRes.ok) {
        res.status(treeRes.status === 404 ? 404 : 502).json({
          error:
            treeRes.status === 404
              ? `Branch "${resolvedBranch}" not found in ${fullRepo}.`
              : `Could not list files in ${fullRepo} (HTTP ${treeRes.status}).`,
        });
        return;
      }

      const treeJson = (await treeRes.json()) as {
        tree?: Array<{ path?: string; type?: string; size?: number }>;
      };
      const allEntries = Array.isArray(treeJson.tree) ? treeJson.tree : [];

      const candidates: Array<{ fullPath: string; relPath: string; size: number; priority: number }> = [];
      let skippedCount = 0;

      for (const item of allEntries) {
        if (item.type !== 'blob' || typeof item.path !== 'string') continue;
        if (prefix && !item.path.startsWith(prefix)) continue;
        const relPath = prefix ? item.path.slice(prefix.length) : item.path;
        if (!relPath || relPath.includes('..') || relPath.startsWith('/')) continue;
        const segs = relPath.split('/');
        if (segs.some((s) => IMPORT_SKIP_SEGMENTS.has(s))) continue;
        if (!IMPORT_ALLOWED_EXT.test(relPath)) {
          skippedCount += 1;
          continue;
        }
        const size = Number(item.size || 0);
        if (size <= 0 || size > 120 * 1024) {
          skippedCount += 1;
          continue;
        }
        const lower = relPath.toLowerCase();
        let priority = 50;
        if (lower === 'app/build.gradle.kts' || lower === 'app/build.gradle') priority = 1;
        else if (lower === 'build.gradle.kts' || lower === 'build.gradle' || lower === 'settings.gradle.kts' || lower === 'settings.gradle') priority = 2;
        else if (lower.endsWith('androidmanifest.xml')) priority = 3;
        else if (lower.includes('mainactivity.')) priority = 4;
        else if (lower.endsWith('strings.xml') || lower.endsWith('colors.xml') || lower.endsWith('themes.xml')) priority = 5;
        else if (lower.includes('/res/layout/')) priority = 6;
        else if (lower.endsWith('.kt') || lower.endsWith('.java')) priority = 10;
        else if (lower.endsWith('.xml')) priority = 20;
        candidates.push({ fullPath: item.path, relPath, size, priority });
      }

      if (candidates.length === 0) {
        res.status(400).json({
          error: target.subPath
            ? `No readable Android source files found under "${target.subPath}" in ${fullRepo}.`
            : `No readable Android source files (.kt, .java, .xml, .gradle, .kts) found in ${fullRepo}.`,
        });
        return;
      }

      candidates.sort((a, b) => a.priority - b.priority || a.relPath.localeCompare(b.relPath));
      const maxFiles = 60;
      const truncated = candidates.length > maxFiles;
      const selected = candidates.slice(0, maxFiles);

      const files: Record<string, string> = {};
      const batchSize = 6;
      for (let i = 0; i < selected.length; i += batchSize) {
        const batch = selected.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (entry) => {
            const cRes = await githubPublicOrAuthedFetch(
              token,
              `/repos/${fullRepo}/contents/${encodeRepoPath(entry.fullPath)}?ref=${encodeURIComponent(resolvedBranch)}`
            );
            if (!cRes.ok) return null;
            const json = (await cRes.json()) as { content?: string; encoding?: string };
            if (typeof json.content !== 'string') return null;
            const decoded = Buffer.from(json.content.replace(/\n/g, ''), 'base64').toString('utf8');
            return { relPath: entry.relPath, decoded };
          })
        );
        for (const r of results) {
          if (r) files[r.relPath] = r.decoded;
        }
      }

      const fileEntries = Object.entries(files);
      if (fileEntries.length === 0) {
        res.status(502).json({ error: 'GitHub returned no readable file contents for this repository.' });
        return;
      }

      // Extract real Android project metadata from the imported files
      const stringsXml = fileEntries.find(([p]) => /res\/values\/strings\.xml$/i.test(p))?.[1] || '';
      const colorsXml = fileEntries.find(([p]) => /res\/values\/colors\.xml$/i.test(p))?.[1] || '';
      const appGradle =
        fileEntries.find(([p]) => /^app\/build\.gradle(\.kts)?$/i.test(p))?.[1] ||
        fileEntries.find(([p]) => /build\.gradle(\.kts)?$/i.test(p))?.[1] ||
        '';
      const settingsGradle = fileEntries.find(([p]) => /^settings\.gradle(\.kts)?$/i.test(p))?.[1] || '';
      const manifestXml = fileEntries.find(([p]) => /AndroidManifest\.xml$/i.test(p))?.[1] || '';

      const fallbackName = (target.subPath ? target.subPath.split('/').pop() : target.repo) || target.repo;
      const appName =
        stringsXml.match(/<string\s+name="app_name"[^>]*>([^<]+)<\/string>/i)?.[1]?.trim() ||
        settingsGradle.match(/rootProject\.name\s*=?\s*["']([^"']+)["']/i)?.[1]?.trim() ||
        fallbackName.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

      const safeOwnerPkg = target.owner.toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';
      const safeRepoPkg = target.repo.toLowerCase().replace(/[^a-z0-9]/g, '') || 'app';
      const packageName =
        appGradle.match(/applicationId\s*=?\s*["']([^"']+)["']/i)?.[1]?.trim() ||
        appGradle.match(/namespace\s*=?\s*["']([^"']+)["']/i)?.[1]?.trim() ||
        manifestXml.match(/package\s*=\s*["']([^"']+)["']/i)?.[1]?.trim() ||
        `com.github.${safeOwnerPkg}.${safeRepoPkg}`;

      const minSdk = Number(appGradle.match(/minSdk(?:Version)?\s*=?\s*(\d{2})/i)?.[1]) || 24;
      const targetSdk = Number(appGradle.match(/targetSdk(?:Version)?\s*=?\s*(\d{2})/i)?.[1]) || 35;
      const primaryColor =
        colorsXml.match(/<color\s+name="(?:colorPrimary|md_theme_primary|primary)"[^>]*>(#[0-9a-fA-F]{6})<\/color>/i)?.[1] ||
        '#0D9488';

      const ktCount = fileEntries.filter(([p]) => p.endsWith('.kt')).length;
      const javaCount = fileEntries.filter(([p]) => p.endsWith('.java')).length;
      const language: 'kotlin' | 'java' = javaCount > ktCount && ktCount === 0 ? 'java' : 'kotlin';

      const screens = fileEntries
        .filter(([p]) => /\/res\/layout\/[a-z0-9_]+\.xml$/i.test(p))
        .slice(0, 12)
        .map(([p], idx) => {
          const base = (p.split('/').pop() || `screen_${idx}`).replace(/\.xml$/i, '');
          const label = base
            .replace(/^(activity_|fragment_|screen_)/i, '')
            .replace(/_/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase()) || `Screen ${idx + 1}`;
          return {
            id: `scr-gh-${idx}`,
            name: label,
            layoutName: base,
            description: `Imported layout ${p}`,
            components: [],
          };
        });

      const plugins: string[] = [];
      const features: string[] = [];
      if (/androidx\.room/i.test(appGradle)) {
        plugins.push('room');
        features.push('Room local database');
      }
      if (/androidx\.media3|exoplayer/i.test(appGradle)) {
        plugins.push('media3');
        features.push('Media3 audio/video playback');
      }
      if (/androidx\.camera/i.test(appGradle)) {
        plugins.push('camerax');
        features.push('CameraX integration');
      }
      if (/POST_NOTIFICATIONS|NotificationCompat/i.test(manifestXml)) {
        plugins.push('notifications');
        features.push('Notifications support');
      }
      if (features.length === 0) {
        features.push(`Imported ${fileEntries.length} source files from ${fullRepo}`);
      }

      res.json({
        ok: true,
        repo: repoJson.full_name || fullRepo,
        branch: resolvedBranch,
        subPath: target.subPath || undefined,
        isPrivate: Boolean(repoJson.private),
        appName,
        packageName,
        description: repoJson.description || `Imported from GitHub (${fullRepo}${target.subPath ? `/${target.subPath}` : ''})`,
        language,
        minSdk,
        targetSdk,
        primaryColor,
        screens,
        plugins,
        features,
        fileCount: fileEntries.length,
        skippedCount,
        truncated,
        files,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API to import repository.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    // Regex catch-all works on both Express 4 and Express 5
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
        ws: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Crash recovery: sweep abandoned or expired temporary attachment sessions on startup & periodically
  try {
    const startupSweep = tempSessionStore.sweepExpiredSessions();
    if (startupSweep.removedSessions > 0 || startupSweep.failedSessions > 0) {
      console.log(
        `Temp attachment startup sweep: removed=${startupSweep.removedSessions}, skippedActive=${startupSweep.skippedActive}, failed=${startupSweep.failedSessions}`
      );
    }
  } catch (err) {
    console.warn('Temp attachment startup sweep warning:', err);
  }
  const tempSweepTimer = setInterval(() => {
    try {
      tempSessionStore.sweepExpiredSessions();
    } catch {
      // Ignore periodic cleanup error; retried on next tick
    }
  }, 15 * 60 * 1000);
  tempSweepTimer.unref();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nice App Factory listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Nice App Factory server:', err);
  process.exit(1);
});
