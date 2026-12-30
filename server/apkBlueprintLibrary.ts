/**
 * Reusable APK Engineering Blueprint Library.
 *
 * This is a decision-support catalogue for the AI Agent, not a claim that
 * these snippets are drop-in Android implementations. The generator must
 * still create and validate the actual app-specific source code.
 */

export type ApkBlueprintId =
  | 'media-player'
  | 'audio-editor'
  | 'spreadsheet'
  | 'offline-reader'
  | 'tts-script-player'
  | 'board-game'
  | 'developer-tool'
  | 'camera'
  | 'business-records'
  | 'generic-utility';

type Blueprint = {
  id: ApkBlueprintId;
  title: string;
  keywords: string[];
  architecture: string[];
  acceptance: string[];
};

const BLUEPRINTS: Blueprint[] = [
  {
    id: 'media-player',
    title: 'Media Player (Nice Multimedia reference)',
    keywords: ['video player', 'music player', 'media player', 'audio player', 'mp4 player', 'gallery player'],
    architecture: [
      'Use AndroidX Media3 ExoPlayer for playback and MediaSessionService for background/session controls.',
      'Use MediaStore for shared device media discovery and SAF for user-selected files/folders; scope permissions by Android version.',
      'Separate library, folder/album browsing, queue, player state, playback controls and settings. Release player/session resources on lifecycle teardown.',
      'Keep offline playback offline unless the user explicitly requests network features.',
    ],
    acceptance: [
      'A selected real content URI plays; seek, pause, resume, previous/next and queue behavior reflect actual player state.',
      'Empty library, permission denial, unsupported media, missing file and playback errors are visible and recoverable.',
      'No fake media rows, simulated progress or success states; test background/foreground and process/lifecycle transitions.',
    ],
  },
  {
    id: 'audio-editor',
    title: 'Audio / MP3 Editor',
    keywords: ['mp3 editor', 'audio editor', 'audio cutter', 'mp3 cutter', 'audio joiner', 'mp3 join', 'audio trim', 'ringtone maker'],
    architecture: [
      'Separate import, waveform/timeline, selection, preview, effects, render/export and recent-output responsibilities.',
      'Use SAF for source selection and destination creation. Preserve originals and write exports through a temporary file followed by validation and atomic finalization where supported.',
      'Use a real format-aware decoder/encoder pipeline for cut/join/effects; do not treat metadata or filename changes as editing.',
      'Represent edit ranges in a documented time/frame model and handle codec/container compatibility explicitly.',
    ],
    acceptance: [
      'Preview plays the exact selected range from the selected source URI.',
      'Cut/join output is a decodable media file with validated duration and non-zero size; unsupported formats produce a clear error.',
      'Cancel, insufficient storage, permission loss, malformed input and export failure leave no falsely successful output or orphaned temp files.',
    ],
  },
  {
    id: 'spreadsheet',
    title: 'Spreadsheet / Excel / Ledger (MOBILE-EXCEL reference)',
    keywords: ['excel', 'spreadsheet', 'worksheet', 'csv editor', 'ledger', 'table editor', 'inventory sheet', 'budget sheet'],
    architecture: [
      'Separate workbook model, cell identity, formula parser/evaluator, dependency graph, validation, formatting, history and file I/O.',
      'Use incremental dependency-based formula recalculation and bounded background work; keep UI updates on the main thread.',
      'Use SAF for CSV/XLSX import/export and validate file structure, formulas and cell types before applying imported data.',
      'Persist workbook state and use bounded undo/redo snapshots with revision/session guards for delayed editor and IME callbacks.',
    ],
    acceptance: [
      'Editing a cell updates dependent formulas from real values; invalid formulas and circular references have explicit results/errors.',
      'CSV/XLSX round-trip preserves supported values; sorting/filtering and undo/redo operate on actual workbook state.',
      'Large sheets remain scrollable and responsive; no canned calculation results or demo rows unless explicitly requested.',
    ],
  },
  {
    id: 'offline-reader',
    title: 'Offline Reader / Library (Nice-Al-Quran reference)',
    keywords: ['quran', 'book reader', 'ebook', 'offline library', 'dictionary', 'scripture', 'reading app', 'tafsir'],
    architecture: [
      'Separate content repository, reader, search, bookmarks/reading position, audio, content-source attribution and settings.',
      'For bundled catalogues, use a versioned SQLite asset with staged copy, version check and integrity_check before atomic replacement.',
      'Keep bookmarks and user progress in validated private storage; use app-scoped media storage and a proper foreground service for ongoing playback.',
      'Never fabricate source text, translation, tafsir, attribution or citations; only display supplied and verified content.',
    ],
    acceptance: [
      'Core reading/search/bookmark workflows work offline with real bundled content and validated database state.',
      'Database upgrade preserves user data and rejects corrupt/incompatible assets without destroying the last valid database.',
      'Audio source, translation and tafsir are clearly distinguished; missing content is reported rather than invented.',
    ],
  },
  {
    id: 'tts-script-player',
    title: 'Script / TTS / Subtitle Player',
    keywords: ['tts', 'text to speech', 'script player', 'voiceover', 'subtitle generator', 'narration', 'speech synthesis'],
    architecture: [
      'Separate document import, text preparation, voice/language selection, provider client, synthesis jobs, subtitle timing, background audio and export.',
      'Use the requested real TTS provider and model; make network, authentication, quota and provider errors explicit.',
      'Persist job state and clean temporary files only after a verified export or explicit cancellation cleanup.',
      'Keep audio segments and subtitle timestamps derived from actual synthesis results; do not invent timing or placeholder audio.',
    ],
    acceptance: [
      'Generated audio is playable and exported from real provider bytes; subtitles align with actual segment timing.',
      'Network loss, quota exhaustion, unsupported voice/language and cancellation produce clear states and do not report false success.',
      'Offline synthesis is not advertised unless an actual offline engine is bundled and tested.',
    ],
  },
  {
    id: 'board-game',
    title: 'Board / Casual Game (MYLUDO reference)',
    keywords: ['ludo', 'chess', 'board game', 'card game', 'quiz game', 'puzzle game', 'snake game', 'casual game'],
    architecture: [
      'Keep deterministic game rules and state transitions in a domain layer separate from rendering, input and sound.',
      'Model legal moves, turn order, win/draw conditions, restart, save/resume and random-number generation explicitly.',
      'Use responsive touch-first board rendering with accessible selected, valid, invalid and current-turn states.',
      'Keep local SFX bundled or use an explicitly configured real source; do not script gameplay to imitate a real engine.',
    ],
    acceptance: [
      'Unit tests cover legal/illegal moves, turn transitions, edge cases, win/draw and restart.',
      'The UI can only perform moves accepted by the rules engine; saved games restore a validated state.',
      'No scripted fake outcomes, hidden forced wins or dead controls.',
    ],
  },
  {
    id: 'developer-tool',
    title: 'Developer Tool / Code Editor / Notebook',
    keywords: ['jupyter', 'notebook', 'code editor', 'ide', 'coding app', 'python editor', 'terminal', 'developer tool'],
    architecture: [
      'Separate editor, project explorer, runtime/server lifecycle, console/output, package management and settings.',
      'Code execution must use a real supported runtime with bounded resources and explicit runtime state; otherwise provide editing assistance only.',
      'Use SAF for user-selected workspace roots and handle persisted URI grants, read/write failures and safe file replacement.',
      'Make editor and toolbars keyboard/IME-aware, lifecycle-safe and usable on compact screens.',
    ],
    acceptance: [
      'File create/open/save/rename/delete actions operate on actual selected files and report permission failures.',
      'Execution output comes only from the real runtime; runtime unavailable, timeout and execution errors are explicit.',
      'No fabricated console output, fake package installation or silent file loss.',
    ],
  },
  {
    id: 'camera',
    title: 'Camera / Image Capture',
    keywords: ['camera app', 'photo editor', 'scanner', 'document scanner', 'image capture', 'qr scanner'],
    architecture: [
      'Use CameraX for capture/preview where applicable; separate camera lifecycle, capture pipeline, image processing and export.',
      'Request camera permission only when the user enters a camera workflow and handle denial/revocation.',
      'Save through MediaStore or SAF with correct content URIs and grant handling; do not expose raw filesystem paths.',
    ],
    acceptance: [
      'Preview and capture use the live camera; saved output opens and decodes successfully.',
      'Permission denial, no camera, interrupted capture, rotation and low storage are handled without false success.',
    ],
  },
  {
    id: 'business-records',
    title: 'Business / Inventory / CRM / Records',
    keywords: ['inventory', 'crm', 'business app', 'sales', 'invoice', 'accounting', 'stock management', 'customer records', 'billing'],
    architecture: [
      'Define normalized entities, relationships, identifiers, validation rules and transaction boundaries before screen design.',
      'Use Room for structured local data, migrations for schema changes and repository/domain separation.',
      'Make create/edit/delete/search/filter/export workflows operate on persisted records; define backup/export and restore behavior.',
      'Treat customer and financial data as sensitive: minimize permissions, avoid logging record contents and protect backups appropriately.',
    ],
    acceptance: [
      'Create, update, delete, search and filter change persisted data and survive process restart.',
      'Totals and reports are computed from stored records and have tested rounding/date boundaries.',
      'Invalid input, duplicate identifiers, failed writes and migration errors are visible and do not corrupt existing records.',
    ],
  },
  {
    id: 'generic-utility',
    title: 'Generic Utility',
    keywords: [],
    architecture: [
      'Classify the core user job and define the smallest domain model that supports it; do not add unrelated modules.',
      'Choose the simplest suitable persistence and Android API; request only permissions required by a user-triggered workflow.',
      'Separate UI, domain logic and data access where complexity warrants it; keep operations cancellable and errors visible.',
    ],
    acceptance: [
      'Every advertised control maps to a real operation and observable result.',
      'Core logic has focused tests; permission, invalid input, cancellation and persistence paths are covered.',
    ],
  },
];

function normalize(value: unknown): string {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    : '';
}

export function selectApkBlueprints(input: {
  command?: string;
  domainCategory?: string;
  projectName?: string;
  features?: string[];
}): Blueprint[] {
  const haystack = [
    input.command,
    input.domainCategory,
    input.projectName,
    ...(Array.isArray(input.features) ? input.features : []),
  ].map(normalize).filter(Boolean).join(' ');

  const scored = BLUEPRINTS
    .filter((blueprint) => blueprint.id !== 'generic-utility')
    .map((blueprint) => ({
      blueprint,
      score: blueprint.keywords.reduce((score, keyword) => {
        const normalizedKeyword = normalize(keyword);
        return score + (normalizedKeyword && haystack.includes(normalizedKeyword) ? 1 : 0);
      }, 0),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const selected = scored.slice(0, 2).map((entry) => entry.blueprint);
  return selected.length ? selected : [BLUEPRINTS.find((item) => item.id === 'generic-utility')!];
}

export function buildApkBlueprintContext(input: {
  command?: string;
  domainCategory?: string;
  projectName?: string;
  features?: string[];
}): string {
  const selected = selectApkBlueprints(input);
  return [
    'REUSABLE APK ENGINEERING BLUEPRINT LIBRARY — SELECTED DOMAIN PATTERNS',
    'Use these as architecture and acceptance-test guidance, not as proof that code already exists. Generate app-specific source, wire every workflow, and verify the actual implementation.',
    ...selected.flatMap((blueprint) => [
      '',
      'BLUEPRINT: ' + blueprint.title,
      'Architecture:',
      ...blueprint.architecture.map((item) => '- ' + item),
      'Acceptance checks:',
      ...blueprint.acceptance.map((item) => '- ' + item),
    ]),
    '',
    'SELECTION RULE: Use only the relevant blueprint(s). If the request spans domains, combine only the required patterns and define ownership boundaries. Do not add unrelated features.',
  ].join('\n');
}
