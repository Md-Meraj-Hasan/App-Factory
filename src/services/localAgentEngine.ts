import {
  AndroidProject,
  CodeLanguage,
  ComponentAction,
  ComponentType,
  DependencyRationale,
  PermissionNote,
  PluginId,
  RepairProposal,
} from '../types/factory';

export interface AgentApiPayload {
  actionTaken: string;
  diagnosis?: string;
  agentSteps: string[];
  screenshotsAnalyzed?: number;
  filePatches?: Array<{ path: string; reason: string; content: string }>;
  source?: 'cloud' | 'local';
  spec: {
    name: string;
    packageName: string;
    summary: string;
    minSdk?: number;
    targetSdk?: number;
    primaryColor: string;
    secondaryColor?: string;
    navigationType?: 'bottom_nav' | 'tabs' | 'single' | 'drawer';
    domainCategory?: string;
    storageStrategy?: string;
    deviceCompatibility?: string;
    permissionNotes?: PermissionNote[];
    dependenciesRationale?: DependencyRationale[];
    knownLimitations?: string[];
    toolsIncluded?: string[];
    sampleItems?: string[];
    features: string[];
    architectureNotes: string[];
    plugins: PluginId[];
    screens: {
      name: string;
      layoutName: string;
      description: string;
      components: {
        type: ComponentType;
        viewId: string;
        label: string;
        hint?: string;
        widthMode?: 'match_parent' | 'wrap_content';
        actionType?: ComponentAction;
        actionTarget?: string;
      }[];
    }[];
    tables: {
      name: string;
      tableName: string;
      columns: { name: string; type: 'Int' | 'Long' | 'String' | 'Boolean' | 'Double'; isPrimary: boolean; nullable: boolean }[];
    }[];
    workflows: {
      trigger: string;
      action: string;
      targetScreen: string;
      usesPlugin?: string;
    }[];
  };
}

type ScreenDraft = AgentApiPayload['spec']['screens'][number];
type TableDraft = AgentApiPayload['spec']['tables'][number];
type WorkflowDraft = AgentApiPayload['spec']['workflows'][number];

interface DomainBlueprint {
  category: string;
  name: string;
  summary: string;
  primaryColor: string;
  secondaryColor: string;
  navigationType: 'bottom_nav' | 'tabs' | 'drawer';
  plugins: PluginId[];
  storageStrategy: string;
  deviceCompatibility: string;
  toolsIncluded: string[];
  sampleItems: string[];
  features: string[];
  permissionNotes: PermissionNote[];
  dependenciesRationale: DependencyRationale[];
  knownLimitations: string[];
  architectureNotes: string[];
  screens: ScreenDraft[];
  tables: TableDraft[];
  workflows: WorkflowDraft[];
}

function toSafeSlug(input: string, maxLen = 22): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(0, maxLen) || 'customapp'
  );
}

function toSnakeCase(input: string, fallback = 'screen_main'): string {
  const s = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return s || fallback;
}

function toPascalCase(input: string, fallback = 'RecordEntity'): string {
  const parts = input
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return fallback;
  return parts
    .slice(0, 3)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join('');
}

function titleCase(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function extractRequestedFeatures(command: string): string[] {
  const normalized = command.replace(/\r\n/g, '\n').trim();
  const lines = normalized
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const numbered: string[] = [];
  for (const line of lines) {
    const cleaned = line
      .replace(/^\d+\s*[.):\-]\s*/, '')
      .replace(/^[-*•]\s*/, '')
      .trim();
    if (cleaned.length >= 3) {
      numbered.push(cleaned);
    }
  }

  if (numbered.length >= 2) {
    return numbered.slice(0, 18);
  }

  const segments = normalized
    .split(/(?:,|;|\band\b|\baur\b)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && s.length <= 120);

  if (segments.length >= 2) {
    return segments.slice(0, 12);
  }

  return [normalized.slice(0, 120)];
}

function buildAudioEditorBlueprint(isPlayerOnly: boolean): DomainBlueprint {
  const appName = isPlayerOnly ? 'Offline Media Player' : 'MP3 Editor Studio';
  const screens: ScreenDraft[] = [
    {
      name: 'Home',
      layoutName: 'activity_main',
      description: 'Clean overview with recent audio projects, quick actions, and section navigation.',
      components: [
        { type: 'toolbar', viewId: 'topAppBar', label: appName, widthMode: 'match_parent', actionType: 'none' },
        { type: 'stat_row', viewId: 'homeStats', label: 'Tracks: 0 | Queue: 0 | Audio: MP3/WAV', widthMode: 'match_parent', actionType: 'none' },
        { type: 'button', viewId: 'btnNewProject', label: 'Pick Audio File (Internal / SD)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_single_audio' },
        { type: 'card', viewId: 'navEditorCard', label: 'Audio Editor (Cut, Join & Waveform)', hint: 'Real PCM waveform, trim range, cut & merge MP3', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_editor' },
        { type: 'card', viewId: 'navPreviewCard', label: 'Preview & Play', hint: 'Seek bar, live timer, volume slider & A/B compare', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_preview' },
        { type: 'card', viewId: 'navImportCard', label: 'Import & Folders', hint: 'Multi-select audio files & scan phone music', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_import' },
        { type: 'card', viewId: 'navEffectsCard', label: 'Effects & Mix', hint: 'Volume gain, fade presets & saved step history', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_effects' },
        { type: 'card', viewId: 'navExportCard', label: 'Export & Save', hint: 'Custom SAF folder & keep original file safe', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_export' },
        { type: 'card', viewId: 'navSettingsCard', label: 'Settings', hint: 'Day/Night theme, storage access & permissions', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
        { type: 'list', viewId: 'recentProjectsList', label: 'Recent exported audio files', widthMode: 'match_parent', actionType: 'none' },
      ],
    },
    {
      name: 'Import',
      layoutName: 'activity_import',
      description: 'Internal storage & SD card SAF audio picker, multi-import, and folder browser.',
      components: [
        { type: 'toolbar', viewId: 'importToolbar', label: 'Import Audio', widthMode: 'match_parent', actionType: 'none' },
        { type: 'button', viewId: 'btnPickSingleAudio', label: 'Pick MP3 / WAV File', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_single_audio' },
        { type: 'button', viewId: 'btnPickMultipleAudio', label: 'Import Multiple Audio Files', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_multiple_audio' },
        { type: 'button', viewId: 'btnScanDeviceAudio', label: 'Scan Phone Audio (MediaStore)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'mediastore_scan' },
        { type: 'button', viewId: 'btnPickAudioFolder', label: 'Select Internal / SD Card Folder', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_tree' },
        { type: 'input', viewId: 'searchAudioInput', label: 'Search imported audio', hint: 'Filter by name, format, or folder', widthMode: 'match_parent', actionType: 'search' },
        { type: 'chip_group', viewId: 'formatFilterChips', label: 'All | MP3 | WAV | Recent', widthMode: 'match_parent', actionType: 'filter' },
        { type: 'list', viewId: 'importedFilesList', label: 'Device audio files (MediaStore)', widthMode: 'match_parent', actionType: 'none' },
      ],
    },
    {
      name: 'Editor',
      layoutName: 'activity_editor',
      description: 'Range selection, preview-before-cut playback, real streaming MP3 cut/trim, and join/merge export.',
      components: [
        { type: 'toolbar', viewId: 'editorToolbar', label: 'Audio Editor', widthMode: 'match_parent', actionType: 'none' },
        { type: 'stat_row', viewId: 'editorTimingRow', label: 'Start: 00:00 | End: 00:30 | Engine: MP3 Stream', widthMode: 'match_parent', actionType: 'none' },
        { type: 'image', viewId: 'waveformCanvasSlot', label: 'Audio Waveform Preview Area', widthMode: 'match_parent', actionType: 'none' },
        { type: 'input', viewId: 'inputStartMs', label: 'Start Time (mm:ss or ms)', hint: 'e.g. 00:10', widthMode: 'match_parent', actionType: 'none' },
        { type: 'input', viewId: 'inputEndMs', label: 'End Time (mm:ss or ms)', hint: 'e.g. 00:45', widthMode: 'match_parent', actionType: 'none' },
        { type: 'button', viewId: 'btnPreviewSelected', label: 'Preview Selected Section', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_preview_range' },
        { type: 'button', viewId: 'btnExportCutMp3', label: 'Cut & Save MP3 (Frame-Sync)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'mp3_cut_export' },
        { type: 'button', viewId: 'btnAddJoinFiles', label: 'Add Files to Join Queue', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_multiple_audio' },
        { type: 'button', viewId: 'btnExportJoinedMp3', label: 'Join & Save Merged MP3', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'mp3_join_export' },
        { type: 'list', viewId: 'editClipsQueue', label: 'Join queue & recent clips', widthMode: 'match_parent', actionType: 'none' },
      ],
    },
    {
      name: 'Effects',
      layoutName: 'activity_effects',
      description: 'Volume gain, fade in, fade out, undo/redo checkpoints, and presets.',
      components: [
        { type: 'toolbar', viewId: 'effectsToolbar', label: 'Effects & Mix', widthMode: 'match_parent', actionType: 'none' },
        { type: 'input', viewId: 'inputVolumePercent', label: 'Volume Level (0 - 200%)', hint: '100', widthMode: 'match_parent', actionType: 'none' },
        { type: 'input', viewId: 'inputFadeInSec', label: 'Fade In Duration (seconds)', hint: '2.0', widthMode: 'match_parent', actionType: 'none' },
        { type: 'input', viewId: 'inputFadeOutSec', label: 'Fade Out Duration (seconds)', hint: '2.0', widthMode: 'match_parent', actionType: 'none' },
        { type: 'chip_group', viewId: 'effectPresets', label: 'Normal | Voice Boost | Soft Fade | Ringtone', widthMode: 'match_parent', actionType: 'filter' },
        { type: 'button', viewId: 'btnApplyEffect', label: 'Save Effect Step (Undoable)', widthMode: 'match_parent', actionType: 'add_record' },
        { type: 'list', viewId: 'undoHistoryList', label: 'Undo / Redo history stack', widthMode: 'match_parent', actionType: 'none' },
      ],
    },
    {
      name: 'Preview',
      layoutName: 'activity_preview',
      description: 'Play, pause, stop, seek, and compare original vs edited audio before saving.',
      components: [
        { type: 'toolbar', viewId: 'previewToolbar', label: 'Preview Playback', widthMode: 'match_parent', actionType: 'none' },
        { type: 'stat_row', viewId: 'playbackStatusRow', label: 'Source: Selected | Mode: Media3 | Status: Ready', widthMode: 'match_parent', actionType: 'none' },
        { type: 'image', viewId: 'waveformCanvasSlot', label: 'Interactive PCM Waveform Preview', widthMode: 'match_parent', actionType: 'none' },
        { type: 'chip_group', viewId: 'compareChips', label: 'Original Audio | Selected Cut | Join Preview', widthMode: 'match_parent', actionType: 'filter' },
        { type: 'button', viewId: 'btnPlayPreview', label: 'Play / Resume Audio', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_play' },
        { type: 'button', viewId: 'btnPausePreview', label: 'Pause Playback', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_pause' },
        { type: 'button', viewId: 'btnStopPreview', label: 'Stop & Reset Position', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_stop' },
        { type: 'list', viewId: 'previewQueueList', label: 'Playback & comparison items', widthMode: 'match_parent', actionType: 'none' },
      ],
    },
    {
      name: 'Export',
      layoutName: 'activity_export',
      description: 'Save cut, joined, or copied MP3 to Internal Storage or SD Card via SAF without overwriting originals.',
      components: [
        { type: 'toolbar', viewId: 'exportToolbar', label: 'Export & Save', widthMode: 'match_parent', actionType: 'none' },
        { type: 'input', viewId: 'inputOutputName', label: 'Output File Name', hint: 'edited_track_v1.mp3', widthMode: 'match_parent', actionType: 'none' },
        { type: 'chip_group', viewId: 'exportFormatChips', label: 'MP3 Frame-Sync | Copy Original', widthMode: 'match_parent', actionType: 'filter' },
        { type: 'button', viewId: 'btnChooseExportFolder', label: 'Choose Output Folder (Internal / SD)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_tree' },
        { type: 'button', viewId: 'btnExportAudio', label: 'Export / Save Copy (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_create_audio' },
        { type: 'button', viewId: 'btnShareAudio', label: 'Share Audio Info / File', widthMode: 'match_parent', actionType: 'share' },
        { type: 'list', viewId: 'exportedHistoryList', label: 'Real export history', widthMode: 'match_parent', actionType: 'none' },
      ],
    },
    {
      name: 'Settings',
      layoutName: 'activity_settings',
      description: 'Theme toggle, persistent SAF folder permissions, and app diagnostics.',
      components: [
        { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
        { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
        { type: 'button', viewId: 'btnManageStorageFolder', label: 'Grant / Update SAF Storage Folder', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_tree' },
        { type: 'card', viewId: 'cardStoragePolicy', label: 'Original File Safety', hint: 'Originals are never overwritten; exports always create a new copy via SAF.', widthMode: 'match_parent', actionType: 'none' },
        { type: 'card', viewId: 'cardPermissionsInfo', label: 'Version-Scoped Permissions', hint: 'Android 13+: READ_MEDIA_AUDIO & POST_NOTIFICATIONS. Older: maxSdkVersion=32.', widthMode: 'match_parent', actionType: 'none' },
      ],
    },
  ];

  return {
    category: isPlayerOnly ? 'music-player' : 'audio-editor',
    name: appName,
    summary:
      'Section-wise Android Audio Editor with real MediaStore audio scanning, Media3 playback & range preview, pure-Kotlin streaming MP3 frame-sync Cut & Join, SAF safe export, and persistent export history.',
    primaryColor: '#0F766E',
    secondaryColor: '#1E293B',
    navigationType: 'bottom_nav',
    plugins: ['media3', 'room', 'notifications'],
    storageStrategy:
      'Uses Android Storage Access Framework (OpenDocument, OpenMultipleDocuments, OpenDocumentTree, CreateDocument) with persistable URI grants plus MediaStore.Audio.Media scanning for real device audio listing — no broad MANAGE_EXTERNAL_STORAGE.',
    deviceCompatibility:
      'Android 7.0+ (minSdk 24, targetSdk 35). Bounded 64–128 KB streaming buffers in Mp3FrameProcessor and Media3 ExoPlayer keep RAM low even on large MP3 files.',
    toolsIncluded: [
      'Real MediaStore Audio Scanner (no fake lists)',
      'Internal & SD Card SAF Audio Picker & Multi-Import',
      'Interactive PCM WaveformView (MediaExtractor + MediaCodec + touch-to-seek)',
      'Media3 ExoPlayer Deck (Play / Pause / Stop / SeekBar / Live Timer / Volume Slider)',
      'Original vs Cut/Join Comparison Switcher',
      'Streaming MP3 Frame-Sync Cut / Trim (background thread)',
      'Streaming MP3 Join / Merge (strips duplicate ID3 tags)',
      'Effect Presets & Persistent Gain Settings (SharedPreferences + History)',
      'SAF Export Copy (Keeps Original Safe)',
      'Day / Night Material 3 Theme',
    ],
    sampleItems: [],
    features: [
      '7 clean sections: Home, Editor, Preview, Import, Effects, Export, Settings',
      'Real PCM WaveformView wired into Editor & Preview with trim-range highlight and tap-to-seek',
      'Real SeekBar, live MM:SS timer, volume slider, and Original vs Edited comparison in Preview',
      'Real device audio listing via MediaStore.Audio.Media (no hardcoded sample tracks)',
      'Pure-Kotlin streaming MPEG Layer III Cut & Join via Mp3FrameProcessor.kt',
      'Saved volume gain & effect preset history via SharedPreferences + LocalHistoryStore.kt',
      'Day/Night theme and responsive Material 3 layouts',
    ],
    permissionNotes: [
      {
        permission: 'android.permission.READ_MEDIA_AUDIO',
        reason: 'Allows browsing real local MP3/WAV/M4A files via MediaStore on Android 13+.',
        minApi: 33,
      },
      {
        permission: 'android.permission.READ_EXTERNAL_STORAGE',
        reason: 'Legacy audio read access for Android 7–12 only (maxSdkVersion=32).',
        minApi: 24,
        maxApi: 32,
      },
      {
        permission: 'android.permission.POST_NOTIFICATIONS',
        reason: 'Shows playback/export status notifications on Android 13+.',
        minApi: 33,
      },
      {
        permission: 'android.permission.FOREGROUND_SERVICE',
        reason: 'Supports continuous audio playback when app is minimized.',
      },
      {
        permission: 'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
        reason: 'Required on Android 14+ for Media3 PlaybackService.',
        minApi: 34,
      },
    ],
    dependenciesRationale: [
      { library: 'androidx.media3:media3-exoplayer:1.4.1', purpose: 'Streaming playback, seeking, volume control, and range preview.' },
      { library: 'androidx.media3:media3-session:1.4.1', purpose: 'MediaSessionService background playback & media controls.' },
      { library: 'androidx.room:room-runtime:2.6.1', purpose: 'Offline SQLite schema ready for extended project metadata.' },
      { library: 'com.google.android.material:material:1.12.0', purpose: 'Responsive Day/Night Material 3 UI.' },
      { library: 'junit:junit:4.13.2', purpose: 'Unit tests verifying Mp3FrameProcessor cut/join stream logic.' },
    ],
    knownLimitations: [
      'Mp3FrameProcessor handles lossless frame-sync cutting & joining for MP3 files only — WAV/M4A/AAC transcoding, DSP fade-in/out rendering, volume boost above 100%, and bitrate re-encoding require adding Media3 Transformer or FFmpegKit.',
      'Physical SD card writes, background notification controls, and real 500 MB+ device latency MUST be verified on an actual Android phone before production release.',
    ],
    architectureNotes: [
      'Includes real Mp3FrameProcessor.kt with streaming MPEG-1/2/2.5 Layer III cut/join and JUnit tests.',
      'Includes real WaveformView.kt (MediaExtractor + MediaCodec RMS extractor, trim highlight & touch-to-seek) wired into Editor & Preview.',
      'Includes real MediaStoreAudioScanner.kt & SafStorageManager.kt (zero hardcoded fake audio names).',
      'Includes real LocalHistoryStore.kt persisting actual exports & effect presets across restarts.',
      'Includes real AudioPlaybackHelper.kt (seekTo, isPlaying, saved volume gain), PlaybackService.kt, and PermissionHelper.kt.',
    ],
    screens,
    tables: [
      {
        name: 'AudioJobRecord',
        tableName: 'audio_jobs',
        columns: [
          { name: 'id', type: 'Long', isPrimary: true, nullable: false },
          { name: 'title', type: 'String', isPrimary: false, nullable: false },
          { name: 'sourceUri', type: 'String', isPrimary: false, nullable: false },
          { name: 'format', type: 'String', isPrimary: false, nullable: false },
          { name: 'sizeBytes', type: 'Long', isPrimary: false, nullable: false },
          { name: 'startMs', type: 'Long', isPrimary: false, nullable: false },
          { name: 'endMs', type: 'Long', isPrimary: false, nullable: false },
          { name: 'operation', type: 'String', isPrimary: false, nullable: false },
          { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
        ],
      },
    ],
    workflows: [
      { trigger: 'Tap Pick Audio File / Import Multiple', action: 'Launch SAF OpenDocument / OpenMultipleDocuments and persist read URI grant.', targetScreen: 'Import', usesPlugin: 'saf' },
      { trigger: 'Tap Preview Selected Section', action: 'Parse start/end ms and play selected range in Media3 ExoPlayer before cutting.', targetScreen: 'Editor', usesPlugin: 'media3' },
      { trigger: 'Tap Save Cut / Join Queue Entry', action: 'Store edit parameters and undo checkpoint in Room SQLite.', targetScreen: 'Editor', usesPlugin: 'room' },
      { trigger: 'Tap Export / Save Copy (SAF)', action: 'Open SAF CreateDocument to write output copy without touching the original file.', targetScreen: 'Export', usesPlugin: 'saf' },
      { trigger: 'Toggle Night Mode', action: 'Switch AppCompatDelegate Day/Night theme immediately.', targetScreen: 'Settings' },
    ],
  };
}

function buildGenericDomainBlueprint(
  kind: 'video' | 'image' | 'pdf' | 'file-manager' | 'code-editor'
): DomainBlueprint {
  if (kind === 'video') {
    return {
      category: 'video-editor',
      name: 'Video Editor Studio',
      summary: 'Section-wise Android Video Editor project with SAF video import, Media3 preview, trim/merge queue, audio track notes, and safe export.',
      primaryColor: '#0E7490',
      secondaryColor: '#1E293B',
      navigationType: 'bottom_nav',
      plugins: ['media3', 'room', 'notifications'],
      storageStrategy: 'Android SAF OpenDocument / OpenDocumentTree / CreateDocument for large video files on Internal Storage & SD Card.',
      deviceCompatibility: 'Android 7.0+ (minSdk 24, targetSdk 35). Uses streaming Media3 playback to prevent OOM on low-RAM phones.',
      toolsIncluded: ['Video Picker (SAF)', 'Media3 Preview', 'Trim & Split Queue', 'Merge Clips List', 'Audio Track Settings', 'SAF Export Copy', 'Day/Night Theme'],
      sampleItems: ['Reel Draft · MP4', 'Travel Clip Trim · MP4', 'Merged Highlight · 1080p'],
      features: ['Section-wise layout: Home, Import, Timeline, Audio, Preview, Export, Settings', 'Preview range before trim/merge', 'SAF safe export keeping originals untouched', 'Room SQLite project queue'],
      permissionNotes: [
        { permission: 'android.permission.READ_MEDIA_AUDIO', reason: 'Read background audio tracks on Android 13+.', minApi: 33 },
        { permission: 'android.permission.READ_EXTERNAL_STORAGE', reason: 'Legacy media read on Android 7–12.', minApi: 24, maxApi: 32 },
        { permission: 'android.permission.POST_NOTIFICATIONS', reason: 'Export progress notifications on Android 13+.', minApi: 33 },
      ],
      dependenciesRationale: [
        { library: 'androidx.media3:media3-exoplayer:1.4.1', purpose: 'Video/audio stream preview and range seeking.' },
        { library: 'androidx.room:room-runtime:2.6.1', purpose: 'Stores timeline projects and clip edit queues offline.' },
        { library: 'junit:junit:4.13.2', purpose: 'Gradle unit testing.' },
      ],
      knownLimitations: [
        'Actual video transcoding, clip concatenation, and audio muxing require adding Media3 Transformer or FFmpegKit and testing on physical hardware.',
        'Frame-by-frame thumbnail timeline rendering is not bundled in the initial starter.',
      ],
      architectureNotes: ['Includes SafStorageManager.kt, AudioPlaybackHelper.kt, PermissionHelper.kt, and AppVerificationTest.kt.'],
      screens: [
        {
          name: 'Home', layoutName: 'activity_main', description: 'Main video workspace.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'Video Editor Studio', widthMode: 'match_parent', actionType: 'none' },
            { type: 'stat_row', viewId: 'statsRow', label: 'Drafts: 0 | Clips: 0 | Storage: SAF', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnPickVideo', label: 'Import Video (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
            { type: 'card', viewId: 'cardTimeline', label: 'Timeline & Trim', hint: 'Start/end range, trim, split & merge queue', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_timeline' },
            { type: 'card', viewId: 'cardAudio', label: 'Audio Track', hint: 'Attach background music or mute', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_audio' },
            { type: 'card', viewId: 'cardExport', label: 'Export & Save', hint: 'Resolution, folder & safe copy export', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_export' },
            { type: 'card', viewId: 'cardSettings', label: 'Settings', hint: 'Theme & SAF permissions', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'list', viewId: 'recentVideosList', label: 'Recent video projects', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Timeline', layoutName: 'activity_timeline', description: 'Video trim & merge range queue.',
          components: [
            { type: 'toolbar', viewId: 'timelineToolbar', label: 'Timeline & Trim', widthMode: 'match_parent', actionType: 'none' },
            { type: 'input', viewId: 'inputTrimStart', label: 'Start Time (mm:ss)', hint: '00:05', widthMode: 'match_parent', actionType: 'none' },
            { type: 'input', viewId: 'inputTrimEnd', label: 'End Time (mm:ss)', hint: '00:45', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnPreviewClip', label: 'Preview Selected Range', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_preview_range' },
            { type: 'button', viewId: 'btnQueueTrim', label: 'Save Trim / Split Step', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'list', viewId: 'clipsQueueList', label: 'Queued clips', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Audio', layoutName: 'activity_audio', description: 'Audio track selection & volume.',
          components: [
            { type: 'toolbar', viewId: 'audioToolbar', label: 'Audio Track', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnPickTrack', label: 'Pick Background Audio (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_single_audio' },
            { type: 'input', viewId: 'inputTrackVolume', label: 'Track Volume (%)', hint: '80', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnSaveTrack', label: 'Save Audio Track Setting', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'list', viewId: 'audioTracksList', label: 'Selected tracks', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Export', layoutName: 'activity_export', description: 'Choose output folder and save copy.',
          components: [
            { type: 'toolbar', viewId: 'exportToolbar', label: 'Export Video', widthMode: 'match_parent', actionType: 'none' },
            { type: 'chip_group', viewId: 'qualityChips', label: '720p | 1080p | Copy Source', widthMode: 'match_parent', actionType: 'filter' },
            { type: 'button', viewId: 'btnExportFolder', label: 'Choose Output Folder (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_tree' },
            { type: 'button', viewId: 'btnSaveExport', label: 'Save Copy via SAF', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_create_file' },
            { type: 'button', viewId: 'btnShareVideo', label: 'Share Summary', widthMode: 'match_parent', actionType: 'share' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Theme and storage preferences.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
            { type: 'card', viewId: 'cardSafInfo', label: 'SAF Storage', hint: 'No broad storage permissions required on Android 13+.', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
      ],
      tables: [
        {
          name: 'VideoProjectRecord',
          tableName: 'video_projects',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'sourceUri', type: 'String', isPrimary: false, nullable: false },
            { name: 'startMs', type: 'Long', isPrimary: false, nullable: false },
            { name: 'endMs', type: 'Long', isPrimary: false, nullable: false },
            { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap Import Video (SAF)', action: 'Open SAF document picker with persistable read permission.', targetScreen: 'Home', usesPlugin: 'saf' },
        { trigger: 'Tap Save Copy via SAF', action: 'Write output video safely without overwriting original.', targetScreen: 'Export', usesPlugin: 'saf' },
      ],
    };
  }

  if (kind === 'image') {
    return {
      category: 'image-editor',
      name: 'Image Editor Studio',
      summary: 'Section-wise Android Image Editor with SAF photo picker, crop/resize/rotate controls, filter presets, text overlay queue, and safe save.',
      primaryColor: '#1D4ED8',
      secondaryColor: '#334155',
      navigationType: 'bottom_nav',
      plugins: ['room', 'camerax'],
      storageStrategy: 'SAF OpenDocument for image import and CreateDocument for PNG/JPEG export without overwriting original photos.',
      deviceCompatibility: 'Android 7.0+ (minSdk 24, targetSdk 35). Use BitmapFactory inSampleSize decoding to avoid OOM on low-RAM phones.',
      toolsIncluded: ['Image Picker (SAF)', 'Camera Capture', 'Crop / Resize / Rotate', 'Filters', 'Text Overlay', 'Safe Export Copy', 'Day/Night Theme'],
      sampleItems: ['Portrait Edit · JPG', 'Thumbnail Crop · PNG', 'Resized Export · 1080w'],
      features: ['Organized sections: Home, Tools, Filters, Text, Export, Settings', 'SAF photo picker & safe export', 'CameraX permission integration', 'Room edit history'],
      permissionNotes: [
        { permission: 'android.permission.CAMERA', reason: 'Optional camera capture when adding new photos directly.', minApi: 24 },
      ],
      dependenciesRationale: [
        { library: 'androidx.camera:camera-core:1.3.4', purpose: 'Optional photo capture inside the app.' },
        { library: 'androidx.room:room-runtime:2.6.1', purpose: 'Saves edit history and export logs offline.' },
        { library: 'junit:junit:4.13.2', purpose: 'Automated Gradle unit testing.' },
      ],
      knownLimitations: [
        'Interactive gesture crop view, live OpenGL/ColorMatrix filter previews, and canvas text drawing require adding a dedicated Android image-processing view (e.g., uCrop or custom Canvas) and device verification.',
      ],
      architectureNotes: ['Includes SafStorageManager.kt, PermissionHelper.kt, and AppVerificationTest.kt.'],
      screens: [
        {
          name: 'Home', layoutName: 'activity_main', description: 'Image library and quick entry.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'Image Editor Studio', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnPickImage', label: 'Pick Image (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
            { type: 'card', viewId: 'cardTransform', label: 'Crop / Resize / Rotate', hint: 'Dimensions, ratio & orientation', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_transform' },
            { type: 'card', viewId: 'cardFilters', label: 'Filters & Adjustments', hint: 'Brightness, contrast & presets', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_filters' },
            { type: 'card', viewId: 'cardExport', label: 'Save & Export', hint: 'Format, quality & SAF destination', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_export' },
            { type: 'card', viewId: 'cardSettings', label: 'Settings', hint: 'Theme & permissions', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'list', viewId: 'recentImagesList', label: 'Recent edits', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Transform', layoutName: 'activity_transform', description: 'Crop, resize and rotate controls.',
          components: [
            { type: 'toolbar', viewId: 'transformToolbar', label: 'Crop & Resize', widthMode: 'match_parent', actionType: 'none' },
            { type: 'image', viewId: 'previewImage', label: 'Selected image preview', widthMode: 'match_parent', actionType: 'none' },
            { type: 'chip_group', viewId: 'ratioChips', label: 'Free | 1:1 | 4:5 | 16:9 | Rotate 90', widthMode: 'match_parent', actionType: 'filter' },
            { type: 'input', viewId: 'inputTargetWidth', label: 'Target Width (px)', hint: '1080', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnApplyTransform', label: 'Save Transform Step', widthMode: 'match_parent', actionType: 'add_record' },
          ],
        },
        {
          name: 'Filters', layoutName: 'activity_filters', description: 'Filter presets and text overlay settings.',
          components: [
            { type: 'toolbar', viewId: 'filtersToolbar', label: 'Filters & Text', widthMode: 'match_parent', actionType: 'none' },
            { type: 'chip_group', viewId: 'filterPresetChips', label: 'Original | Warm | Cool | Mono | Vivid', widthMode: 'match_parent', actionType: 'filter' },
            { type: 'input', viewId: 'inputTextOverlay', label: 'Caption / Watermark Text', hint: 'Add text overlay', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnSaveFilter', label: 'Save Filter / Text Step', widthMode: 'match_parent', actionType: 'add_record' },
          ],
        },
        {
          name: 'Export', layoutName: 'activity_export', description: 'Export image copy safely via SAF.',
          components: [
            { type: 'toolbar', viewId: 'exportToolbar', label: 'Export Image', widthMode: 'match_parent', actionType: 'none' },
            { type: 'chip_group', viewId: 'formatChips', label: 'JPEG | PNG | WEBP', widthMode: 'match_parent', actionType: 'filter' },
            { type: 'button', viewId: 'btnExportImage', label: 'Save Image Copy (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_create_file' },
            { type: 'button', viewId: 'btnShareImage', label: 'Share Summary', widthMode: 'match_parent', actionType: 'share' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Theme & app settings.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
          ],
        },
      ],
      tables: [
        {
          name: 'ImageEditRecord',
          tableName: 'image_edits',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'operation', type: 'String', isPrimary: false, nullable: false },
            { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap Pick Image (SAF)', action: 'Open SAF document picker for images.', targetScreen: 'Home', usesPlugin: 'saf' },
        { trigger: 'Tap Save Image Copy (SAF)', action: 'Create new output file keeping original safe.', targetScreen: 'Export', usesPlugin: 'saf' },
      ],
    };
  }

  if (kind === 'pdf') {
    return {
      category: 'pdf-editor',
      name: 'PDF Toolkit Pro',
      summary: 'Section-wise Android PDF Toolkit with SAF import, page navigation & search queue, merge/split/annotation options, and safe export.',
      primaryColor: '#0F766E',
      secondaryColor: '#334155',
      navigationType: 'bottom_nav',
      plugins: ['room'],
      storageStrategy: 'Pure Android SAF (OpenDocument, OpenMultipleDocuments, CreateDocument) — zero broad storage permissions required on Android 7–15.',
      deviceCompatibility: 'Android 7.0+ (minSdk 24, targetSdk 35). Native android.graphics.pdf.PdfRenderer renders pages safely with low memory overhead.',
      toolsIncluded: ['PDF Picker (SAF)', 'Multi-PDF Import', 'Page Navigation & Zoom', 'Merge / Split Queue', 'Annotation Notes', 'SAF Export Copy', 'Day/Night Theme'],
      sampleItems: ['Invoice Bundle · PDF', 'Scanned Contract · 4 pages', 'Study Notes · A4'],
      features: ['Sections: Home, Import, Pages, Tools, Export, Settings', 'Zero broad storage perms via SAF', 'Room job & annotation history', 'Day/Night theme'],
      permissionNotes: [],
      dependenciesRationale: [
        { library: 'androidx.room:room-runtime:2.6.1', purpose: 'Stores recent PDF documents, annotations, and job history offline.' },
        { library: 'com.google.android.material:material:1.12.0', purpose: 'Material 3 Day/Night UI components.' },
        { library: 'junit:junit:4.13.2', purpose: 'Gradle unit testing.' },
      ],
      knownLimitations: [
        'Full PDF text extraction, embedded search indexing, ink annotations, and multi-PDF binary merging require adding PdfBox-Android or iText/MuPDF and verifying on an Android device.',
      ],
      architectureNotes: ['Includes SafStorageManager.kt, PermissionHelper.kt, and AppVerificationTest.kt.'],
      screens: [
        {
          name: 'Home', layoutName: 'activity_main', description: 'Main PDF workspace.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'PDF Toolkit Pro', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnOpenPdf', label: 'Import PDF File (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
            { type: 'card', viewId: 'cardPages', label: 'Pages & Search', hint: 'Navigate pages, zoom & text notes', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_pages' },
            { type: 'card', viewId: 'cardTools', label: 'Merge / Split / Annotate', hint: 'Page ranges & PDF batch tasks', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_tools' },
            { type: 'card', viewId: 'cardExport', label: 'Export & Share', hint: 'Save copy via SAF without overwriting source', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_export' },
            { type: 'card', viewId: 'cardSettings', label: 'Settings', hint: 'Theme & SAF info', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'list', viewId: 'recentPdfList', label: 'Recent PDF files', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Pages', layoutName: 'activity_pages', description: 'Page viewer & search.',
          components: [
            { type: 'toolbar', viewId: 'pagesToolbar', label: 'Pages & Zoom', widthMode: 'match_parent', actionType: 'none' },
            { type: 'input', viewId: 'searchPdfInput', label: 'Search notes or page #', hint: 'Enter keyword or page', widthMode: 'match_parent', actionType: 'search' },
            { type: 'image', viewId: 'pdfPreviewSurface', label: 'PDF Page Render Area', widthMode: 'match_parent', actionType: 'none' },
            { type: 'list', viewId: 'pdfNotesList', label: 'Saved page notes', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Tools', layoutName: 'activity_tools', description: 'PDF merge, split & annotations.',
          components: [
            { type: 'toolbar', viewId: 'toolsToolbar', label: 'PDF Tools', widthMode: 'match_parent', actionType: 'none' },
            { type: 'chip_group', viewId: 'pdfToolChips', label: 'Merge | Split | Rotate | Annotate | Compress', widthMode: 'match_parent', actionType: 'filter' },
            { type: 'input', viewId: 'inputPageRange', label: 'Page Range', hint: 'e.g. 1-3, 5', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnSavePdfJob', label: 'Queue PDF Task', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'list', viewId: 'pdfJobsList', label: 'Queued tasks', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Export', layoutName: 'activity_export', description: 'Save PDF safely via SAF.',
          components: [
            { type: 'toolbar', viewId: 'exportToolbar', label: 'Export PDF', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnExportPdf', label: 'Save PDF Copy (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_create_file' },
            { type: 'button', viewId: 'btnSharePdf', label: 'Share Summary', widthMode: 'match_parent', actionType: 'share' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Day/Night theme and storage policy.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
          ],
        },
      ],
      tables: [
        {
          name: 'PdfJobRecord',
          tableName: 'pdf_jobs',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'pageRange', type: 'String', isPrimary: false, nullable: false },
            { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap Import PDF File (SAF)', action: 'Launch SAF document picker for PDFs.', targetScreen: 'Home', usesPlugin: 'saf' },
        { trigger: 'Tap Save PDF Copy (SAF)', action: 'Export copy safely via SAF CreateDocument.', targetScreen: 'Export', usesPlugin: 'saf' },
      ],
    };
  }

  if (kind === 'file-manager') {
    return {
      category: 'file-manager',
      name: 'Smart File Manager',
      summary: 'Section-wise Android File Manager using SAF tree access for Internal Storage & SD Card browsing, recent files, search, copy/move/rename/delete metadata, and sharing.',
      primaryColor: '#0D9488',
      secondaryColor: '#1E293B',
      navigationType: 'bottom_nav',
      plugins: ['room'],
      storageStrategy: 'Pure Android SAF OpenDocumentTree with takePersistableUriPermission for Internal Storage & SD Card folders across Android 7–15.',
      deviceCompatibility: 'Android 7.0+ (minSdk 24, targetSdk 35).',
      toolsIncluded: ['SAF Folder Browser', 'Internal & SD Card Tree Access', 'Search & Filter', 'Copy / Move / Rename Actions', 'Share File Intent', 'Recent Files History', 'Day/Night Theme'],
      sampleItems: ['Downloads Folder', 'Documents Folder', 'Music Folder', 'SD Card Backup'],
      features: ['Sections: Home, Browse, Recent, Actions, Settings', 'Zero MANAGE_EXTERNAL_STORAGE required', 'Persistent folder access across app restarts'],
      permissionNotes: [],
      dependenciesRationale: [
        { library: 'androidx.room:room-runtime:2.6.1', purpose: 'Remembers bookmarked folders and recent file logs.' },
        { library: 'junit:junit:4.13.2', purpose: 'Automated Gradle unit testing.' },
      ],
      knownLimitations: [
        'Low-level system root paths (/data, /system) are intentionally inaccessible under Android Scoped Storage.',
        'Bulk move/delete inside deep SAF trees requires adding androidx.documentfile:documentfile and verifying on physical SD cards.',
      ],
      architectureNotes: ['Includes SafStorageManager.kt, PermissionHelper.kt, and AppVerificationTest.kt.'],
      screens: [
        {
          name: 'Home', layoutName: 'activity_main', description: 'Storage overview and bookmarked SAF folders.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'Smart File Manager', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnAddFolder', label: 'Grant Folder Access (Internal / SD)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_tree' },
            { type: 'button', viewId: 'btnOpenFile', label: 'Open Any File (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
            { type: 'card', viewId: 'cardActions', label: 'File Actions', hint: 'Copy, move, rename & organize queue', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_actions' },
            { type: 'card', viewId: 'cardSettings', label: 'Settings', hint: 'Theme & permissions', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'input', viewId: 'searchFilesInput', label: 'Search bookmarked items', hint: 'Type file or folder name', widthMode: 'match_parent', actionType: 'search' },
            { type: 'list', viewId: 'bookmarkedFoldersList', label: 'Recent files & folders', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Actions', layoutName: 'activity_actions', description: 'Copy, move, rename, delete & share.',
          components: [
            { type: 'toolbar', viewId: 'actionsToolbar', label: 'File Actions', widthMode: 'match_parent', actionType: 'none' },
            { type: 'chip_group', viewId: 'opChips', label: 'Copy | Move | Rename | Delete', widthMode: 'match_parent', actionType: 'filter' },
            { type: 'button', viewId: 'btnCreateCopy', label: 'Save Copy via SAF', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_create_file' },
            { type: 'button', viewId: 'btnShareSummary', label: 'Share File Info', widthMode: 'match_parent', actionType: 'share' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Theme & storage info.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
          ],
        },
      ],
      tables: [
        {
          name: 'FileBookmark',
          tableName: 'file_bookmarks',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'uri', type: 'String', isPrimary: false, nullable: false },
            { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap Grant Folder Access', action: 'Persist SAF tree URI across restarts.', targetScreen: 'Home', usesPlugin: 'saf' },
      ],
    };
  }

  return {
    category: 'code-editor',
    name: 'Pocket Code Editor',
    summary: 'Section-wise Android Code Editor with SAF file open/save, project file list, editor workspace, console log view, and Day/Night theme.',
    primaryColor: '#4338CA',
    secondaryColor: '#0F172A',
    navigationType: 'bottom_nav',
    plugins: ['room'],
    storageStrategy: 'SAF OpenDocument / OpenDocumentTree / CreateDocument to edit and save source files directly on Internal Storage & SD Card.',
    deviceCompatibility: 'Android 7.0+ (minSdk 24, targetSdk 35).',
    toolsIncluded: ['SAF Code File Picker', 'File Manager History', 'Editor Workspace', 'Console View', 'Safe Save Copy', 'Day/Night Theme'],
    sampleItems: ['MainActivity.kt', 'index.html', 'script.js', 'notes.json'],
    features: ['Sections: Home, Files, Editor, Console, Settings', 'SAF safe file open/save', 'Room recent files database'],
    permissionNotes: [],
    dependenciesRationale: [
      { library: 'androidx.room:room-runtime:2.6.1', purpose: 'Persists recent files and console snippets.' },
      { library: 'junit:junit:4.13.2', purpose: 'Automated Gradle unit testing.' },
    ],
    knownLimitations: [
      'Full syntax highlighting (e.g., Sora Editor / Tree-sitter) and on-device compiler/runtime execution are NOT bundled in this starter project.',
    ],
    architectureNotes: ['Includes SafStorageManager.kt, PermissionHelper.kt, and AppVerificationTest.kt.'],
    screens: [
      {
        name: 'Home', layoutName: 'activity_main', description: 'Recent projects & quick file open.',
        components: [
          { type: 'toolbar', viewId: 'topAppBar', label: 'Pocket Code Editor', widthMode: 'match_parent', actionType: 'none' },
          { type: 'button', viewId: 'btnOpenSource', label: 'Open Source File (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
          { type: 'card', viewId: 'cardEditor', label: 'Editor', hint: 'Edit code & save copy', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_editor' },
          { type: 'card', viewId: 'cardConsole', label: 'Console & Output', hint: 'Logs and validation output', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_console' },
          { type: 'card', viewId: 'cardSettings', label: 'Settings', hint: 'Theme & font preferences', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
          { type: 'list', viewId: 'recentCodeFiles', label: 'Recent files', widthMode: 'match_parent', actionType: 'none' },
        ],
      },
      {
        name: 'Editor', layoutName: 'activity_editor', description: 'Source editing area.',
        components: [
          { type: 'toolbar', viewId: 'editorToolbar', label: 'Code Editor', widthMode: 'match_parent', actionType: 'none' },
          { type: 'input', viewId: 'codeInputArea', label: 'Code buffer', hint: 'Paste or edit source code', widthMode: 'match_parent', actionType: 'none' },
          { type: 'button', viewId: 'btnSaveSource', label: 'Save File Copy (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_create_file' },
          { type: 'button', viewId: 'btnShareCode', label: 'Share Snippet', widthMode: 'match_parent', actionType: 'share' },
        ],
      },
      {
        name: 'Console', layoutName: 'activity_console', description: 'Build & error log notes.',
        components: [
          { type: 'toolbar', viewId: 'consoleToolbar', label: 'Console', widthMode: 'match_parent', actionType: 'none' },
          { type: 'button', viewId: 'btnAddLog', label: 'Add Diagnostic Note', widthMode: 'match_parent', actionType: 'add_record' },
          { type: 'list', viewId: 'consoleLogsList', label: 'Console entries', widthMode: 'match_parent', actionType: 'none' },
        ],
      },
      {
        name: 'Settings', layoutName: 'activity_settings', description: 'Theme settings.',
        components: [
          { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
          { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
        ],
      },
    ],
    tables: [
      {
        name: 'CodeFileRecord',
        tableName: 'code_files',
        columns: [
          { name: 'id', type: 'Long', isPrimary: true, nullable: false },
          { name: 'title', type: 'String', isPrimary: false, nullable: false },
          { name: 'language', type: 'String', isPrimary: false, nullable: false },
          { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
        ],
      },
    ],
    workflows: [
      { trigger: 'Tap Open Source File (SAF)', action: 'Open local source file safely.', targetScreen: 'Home', usesPlugin: 'saf' },
    ],
  };
}

function buildExtendedDomainBlueprint(
  kind: 'video-player' | 'browser' | 'ecommerce' | 'education' | 'game'
): DomainBlueprint {
  if (kind === 'video-player') {
    return {
      category: 'video-player',
      name: 'HD Video Player',
      summary: 'Offline Media3-ready video player with local folder scanning, playlists, subtitle picker, and Day/Night playback controls.',
      primaryColor: '#0E7490',
      secondaryColor: '#0F172A',
      navigationType: 'bottom_nav',
      storageStrategy: 'Android SAF + scoped MediaStore video discovery (API 33+ READ_MEDIA_VIDEO, API <=32 READ_EXTERNAL_STORAGE). Room stores playlists and resume timestamps.',
      deviceCompatibility: 'Hardware decoding via Media3 ExoPlayer keeps CPU & battery usage low across entry-level and flagship Android devices.',
      plugins: ['media3', 'room', 'notifications'],
      toolsIncluded: ['Video File Picker (SAF)', 'Playlist Queue', 'Subtitle Picker (SRT/VTT)', 'Playback Controls', 'Settings'],
      sampleItems: [],
      permissionNotes: [
        { permission: 'READ_MEDIA_VIDEO', reason: 'Discover local videos on Android 13+.', minApi: 33 },
        { permission: 'READ_EXTERNAL_STORAGE', reason: 'Legacy local video read on Android 12 and below.', maxApi: 32 },
        { permission: 'POST_NOTIFICATIONS', reason: 'Show playback notification controls on Android 13+.', minApi: 33 },
      ],
      dependenciesRationale: [
        { library: 'androidx.media3:media3-exoplayer', purpose: 'Adaptive hardware-accelerated video decoding.' },
        { library: 'androidx.room:room-runtime', purpose: 'Persist playlists and last-played position offline.' },
      ],
      knownLimitations: [
        'Touch brightness/volume swipe overlays and embedded ASS/SSA subtitle styling require adding a custom PlayerView gesture controller and libass extension.',
        'Hardware codec support varies by phone chipset; verify 4K/HEVC files on physical Android hardware.',
      ],
      features: [
        'SAF local video file picker & folder access',
        'Media3 ExoPlayer playback controls (Play, Pause, Stop)',
        'Playlist management with Room persistence',
        'External subtitle file picker (SRT/VTT)',
        'Day/Night theme toggle',
      ],
      architectureNotes: [
        'Organized into 4 focused sections: Library, Player, Playlists, Settings.',
        'No broad MANAGE_EXTERNAL_STORAGE; originals remain untouched.',
      ],
      screens: [
        {
          name: 'Main', layoutName: 'activity_main', description: 'Video library and quick navigation.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'HD Video Player', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnPickVideo', label: 'Open Video (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
            { type: 'button', viewId: 'btnOpenPlayer', label: 'Open Player', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_player' },
            { type: 'button', viewId: 'btnOpenPlaylists', label: 'Playlists', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_playlists' },
            { type: 'button', viewId: 'btnOpenSettings', label: 'Settings', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'list', viewId: 'videoLibraryList', label: 'Recent Videos', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Player', layoutName: 'activity_player', description: 'Playback controls and subtitle picker.',
          components: [
            { type: 'toolbar', viewId: 'playerToolbar', label: 'Player', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnPlay', label: 'Play', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_play' },
            { type: 'button', viewId: 'btnPause', label: 'Pause', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_pause' },
            { type: 'button', viewId: 'btnPickSubtitle', label: 'Load Subtitle (SRT/VTT)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
            { type: 'button', viewId: 'btnStop', label: 'Stop', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'audio_stop' },
          ],
        },
        {
          name: 'Playlists', layoutName: 'activity_playlists', description: 'Organize saved playlists.',
          components: [
            { type: 'toolbar', viewId: 'playlistsToolbar', label: 'Playlists', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnAddPlaylist', label: 'New Playlist', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'list', viewId: 'playlistItemsList', label: 'Saved Playlists', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Theme and compatibility.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
          ],
        },
      ],
      tables: [
        {
          name: 'VideoPlaylistRecord', tableName: 'video_playlists',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'sourceUri', type: 'String', isPrimary: false, nullable: false },
            { name: 'lastPositionMs', type: 'Long', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap Open Video (SAF)', action: 'Pick local video via Android SAF.', targetScreen: 'Main', usesPlugin: 'saf' },
        { trigger: 'Tap Open Player', action: 'Open Media3 playback controls.', targetScreen: 'Player', usesPlugin: 'media3' },
      ],
    };
  }

  if (kind === 'browser') {
    return {
      category: 'browser',
      name: 'Fast Web Browser',
      summary: 'Lightweight mobile browser shell with URL navigation, bookmarks, history, SAF download folder, and safe Day/Night reading.',
      primaryColor: '#1D4ED8',
      secondaryColor: '#0F172A',
      navigationType: 'bottom_nav',
      storageStrategy: 'Room stores bookmarks & history offline. Android SAF lets users pick their preferred download folder.',
      deviceCompatibility: 'Designed to stay memory-efficient on low-RAM phones with minimal background overhead.',
      plugins: ['room', 'notifications'],
      toolsIncluded: ['Address Bar & Bookmarks', 'History', 'Downloads', 'Settings'],
      sampleItems: [],
      permissionNotes: [
        { permission: 'INTERNET', reason: 'Load web pages requested by the user.' },
        { permission: 'POST_NOTIFICATIONS', reason: 'Optional download status alerts on Android 13+.', minApi: 33 },
      ],
      dependenciesRationale: [
        { library: 'androidx.room:room-runtime', purpose: 'Store bookmarks, open tab records, and browsing history locally.' },
      ],
      knownLimitations: [
        'Full Chromium multi-tab WebView sandboxing, ad-blocking filter lists, and background DownloadManager queue need dedicated WebViewClient/DownloadListener implementation.',
        'Always verify SSL error handling and disable mixed content before publishing a browser app.',
      ],
      features: [
        'Bookmark manager backed by Room SQLite',
        'Browsing history list with quick search',
        'SAF download folder picker',
        'Share link action',
        'Day/Night theme switch',
      ],
      architectureNotes: [
        'Clean 4-section architecture: Home, Bookmarks, History, Settings.',
        'Safe AndroidManifest defaults with hardware-backed Keystore helper included.',
      ],
      screens: [
        {
          name: 'Main', layoutName: 'activity_main', description: 'URL input and browser shortcuts.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'Fast Web Browser', widthMode: 'match_parent', actionType: 'none' },
            { type: 'input', viewId: 'etUrl', label: 'Search or enter URL', hint: 'https://developer.android.com', widthMode: 'match_parent', actionType: 'search' },
            { type: 'button', viewId: 'btnSaveBookmark', label: 'Save Bookmark', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'button', viewId: 'btnOpenBookmarks', label: 'Bookmarks', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_bookmarks' },
            { type: 'button', viewId: 'btnOpenHistory', label: 'History', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_history' },
            { type: 'button', viewId: 'btnOpenSettings', label: 'Settings', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'list', viewId: 'quickBookmarksList', label: 'Saved Bookmarks', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Bookmarks', layoutName: 'activity_bookmarks', description: 'Saved web bookmarks.',
          components: [
            { type: 'toolbar', viewId: 'bookmarksToolbar', label: 'Bookmarks', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnAddBookmark', label: 'Add Bookmark', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'list', viewId: 'bookmarksList', label: 'Saved Bookmarks', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'History', layoutName: 'activity_history', description: 'Recent visited entries and download folder.',
          components: [
            { type: 'toolbar', viewId: 'historyToolbar', label: 'History & Downloads', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnPickDownloadFolder', label: 'Select Download Folder (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_tree' },
            { type: 'list', viewId: 'historyList', label: 'History Entries', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Appearance and privacy.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
          ],
        },
      ],
      tables: [
        {
          name: 'BookmarkRecord', tableName: 'bookmarks',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'url', type: 'String', isPrimary: false, nullable: false },
            { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap Select Download Folder', action: 'Persist user SAF download directory.', targetScreen: 'History', usesPlugin: 'saf' },
      ],
    };
  }

  if (kind === 'ecommerce') {
    return {
      category: 'ecommerce',
      name: 'ShopKart Store',
      summary: 'Offline-first mobile commerce catalog with products, shopping cart, order history, shareable listings, and Day/Night mode.',
      primaryColor: '#047857',
      secondaryColor: '#1E293B',
      navigationType: 'bottom_nav',
      storageStrategy: 'Room SQLite caches catalog items, cart state, and order history locally for instant launch even offline.',
      deviceCompatibility: 'Lightweight RecyclerView + Material 3 cards run smoothly on budget and flagship Android phones.',
      plugins: ['room', 'notifications'],
      toolsIncluded: ['Product Catalog', 'Shopping Cart', 'Order History', 'Settings'],
      sampleItems: [],
      permissionNotes: [
        { permission: 'POST_NOTIFICATIONS', reason: 'Send order status updates on Android 13+.', minApi: 33 },
      ],
      dependenciesRationale: [
        { library: 'androidx.room:room-runtime', purpose: 'Persist cart items and offline order history.' },
      ],
      knownLimitations: [
        'Live payment gateway checkout (Stripe/Razorpay/UPI), inventory sync API, and user login require connecting a verified HTTPS backend.',
        'Never store payment card details locally; use tokenized server-side checkout.',
      ],
      features: [
        'Product catalog with search & quick add',
        'Shopping cart persisted in Room SQLite',
        'Order history log',
        'Share product details',
        'Day/Night theme switch',
      ],
      architectureNotes: [
        'Structured into 4 sections: Catalog, Cart, Orders, Settings.',
        'Includes Android Keystore SecureStorageHelper for future session tokens.',
      ],
      screens: [
        {
          name: 'Main', layoutName: 'activity_main', description: 'Product catalog and quick search.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'ShopKart Store', widthMode: 'match_parent', actionType: 'none' },
            { type: 'input', viewId: 'etSearchProduct', label: 'Search products...', hint: 'Search catalog', widthMode: 'match_parent', actionType: 'search' },
            { type: 'button', viewId: 'btnAddProduct', label: 'Add Product Listing', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'button', viewId: 'btnOpenCart', label: 'View Cart', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_cart' },
            { type: 'button', viewId: 'btnOpenOrders', label: 'Orders', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_orders' },
            { type: 'button', viewId: 'btnOpenSettings', label: 'Settings', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'list', viewId: 'catalogList', label: 'Products', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Cart', layoutName: 'activity_cart', description: 'Shopping cart items.',
          components: [
            { type: 'toolbar', viewId: 'cartToolbar', label: 'Shopping Cart', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnAddToCart', label: 'Add Cart Item', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'button', viewId: 'btnShareCart', label: 'Share Order Summary', widthMode: 'match_parent', actionType: 'share' },
            { type: 'list', viewId: 'cartList', label: 'Cart Items', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Orders', layoutName: 'activity_orders', description: 'Saved order history.',
          components: [
            { type: 'toolbar', viewId: 'ordersToolbar', label: 'Orders', widthMode: 'match_parent', actionType: 'none' },
            { type: 'list', viewId: 'ordersList', label: 'Recent Orders', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Store preferences.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
          ],
        },
      ],
      tables: [
        {
          name: 'StoreItemRecord', tableName: 'store_items',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'priceCents', type: 'Long', isPrimary: false, nullable: false },
            { name: 'inCart', type: 'Boolean', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap View Cart', action: 'Open shopping cart summary.', targetScreen: 'Cart' },
      ],
    };
  }

  if (kind === 'education') {
    return {
      category: 'education',
      name: 'LearnHub Offline',
      summary: 'Offline-first study & quiz app with lessons, practice quizzes, progress tracking, document import, and RTL/multi-language strings.',
      primaryColor: '#4338CA',
      secondaryColor: '#1E293B',
      navigationType: 'bottom_nav',
      storageStrategy: 'Room SQLite stores lessons, quiz attempts, and completion progress offline. SAF lets learners import PDF/notes.',
      deviceCompatibility: 'Optimized for offline classrooms and entry-level Android phones with low storage usage.',
      plugins: ['room', 'notifications'],
      toolsIncluded: ['Lessons', 'Quizzes', 'Progress Tracker', 'Settings'],
      sampleItems: [],
      permissionNotes: [
        { permission: 'POST_NOTIFICATIONS', reason: 'Optional daily study reminders on Android 13+.', minApi: 33 },
      ],
      dependenciesRationale: [
        { library: 'androidx.room:room-runtime', purpose: 'Store offline lessons, quiz scores, and learning streaks.' },
      ],
      knownLimitations: [
        'Remote video courses, instructor dashboards, and synced certificates require connecting a server backend.',
        'Timed exam anti-cheat modes and rich LaTeX rendering require specialized libraries.',
      ],
      features: [
        'Offline lessons & study notes',
        'Practice quiz tracker saved in Room',
        'SAF study material import',
        'Progress history & share achievement',
        'English, Hindi, Urdu (RTL), Arabic (RTL) strings.xml',
      ],
      architectureNotes: [
        'Organized into 4 clean sections: Lessons, Quiz, Progress, Settings.',
        'Includes RTL support and scalable typography (sp units).',
      ],
      screens: [
        {
          name: 'Main', layoutName: 'activity_main', description: 'Lessons dashboard and study actions.',
          components: [
            { type: 'toolbar', viewId: 'topAppBar', label: 'LearnHub Offline', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnImportNotes', label: 'Import Study Pack (SAF)', widthMode: 'match_parent', actionType: 'open_plugin', actionTarget: 'saf_open_file' },
            { type: 'button', viewId: 'btnOpenQuiz', label: 'Start Practice Quiz', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_quiz' },
            { type: 'button', viewId: 'btnOpenProgress', label: 'My Progress', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_progress' },
            { type: 'button', viewId: 'btnOpenSettings', label: 'Settings', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
            { type: 'list', viewId: 'lessonsList', label: 'Lessons', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Quiz', layoutName: 'activity_quiz', description: 'Interactive quiz records.',
          components: [
            { type: 'toolbar', viewId: 'quizToolbar', label: 'Practice Quiz', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnAddQuizItem', label: 'Add Quiz Question', widthMode: 'match_parent', actionType: 'add_record' },
            { type: 'list', viewId: 'quizList', label: 'Quiz Questions', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Progress', layoutName: 'activity_progress', description: 'Completed lessons and quiz scores.',
          components: [
            { type: 'toolbar', viewId: 'progressToolbar', label: 'My Progress', widthMode: 'match_parent', actionType: 'none' },
            { type: 'button', viewId: 'btnShareProgress', label: 'Share Study Progress', widthMode: 'match_parent', actionType: 'share' },
            { type: 'list', viewId: 'progressList', label: 'Completed Milestones', widthMode: 'match_parent', actionType: 'none' },
          ],
        },
        {
          name: 'Settings', layoutName: 'activity_settings', description: 'Theme and reminders.',
          components: [
            { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
            { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
          ],
        },
      ],
      tables: [
        {
          name: 'LessonProgressRecord', tableName: 'lesson_progress',
          columns: [
            { name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { name: 'title', type: 'String', isPrimary: false, nullable: false },
            { name: 'scorePercent', type: 'Int', isPrimary: false, nullable: false },
            { name: 'completed', type: 'Boolean', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [
        { trigger: 'Tap Import Study Pack', action: 'Import offline notes via Android SAF.', targetScreen: 'Main', usesPlugin: 'saf' },
      ],
    };
  }

  return {
    category: 'game-studio',
    name: 'Arcade Pulse Game',
    summary: 'Lightweight offline Android game starter with levels, high-score leaderboard (Room), sound/vibration toggles, and Day/Night UI.',
    primaryColor: '#7C3AED',
    secondaryColor: '#0F172A',
    navigationType: 'bottom_nav',
    storageStrategy: 'Room SQLite stores local high scores, unlocked levels, and player progress completely offline.',
    deviceCompatibility: 'Minimal memory footprint suitable for both entry-level and high-refresh-rate Android phones.',
    plugins: ['room', 'sensors'],
    toolsIncluded: ['Play Arena', 'Levels', 'High Scores', 'Settings'],
    sampleItems: [],
    permissionNotes: [],
    dependenciesRationale: [
      { library: 'androidx.room:room-runtime', purpose: 'Save offline high scores and unlocked level progress.' },
    ],
    knownLimitations: [
      'Complex 2D physics (Box2D/libGDX), 3D rendering (OpenGL/Unity/Godot), sound effects banks, and online multiplayer require integrating a dedicated game engine.',
      'Frame-rate pacing and touch latency must be tested on real Android devices.',
    ],
    features: [
      'Offline level progression tracker',
      'Local high-score board (Room SQLite)',
      'Share best score',
      'Day/Night theme toggle',
    ],
    architectureNotes: [
      'Clean 4-section game shell: Home, Levels, High Scores, Settings.',
      'No unnecessary storage or network permissions required.',
    ],
    screens: [
      {
        name: 'Main', layoutName: 'activity_main', description: 'Game launcher and quick actions.',
        components: [
          { type: 'toolbar', viewId: 'topAppBar', label: 'Arcade Pulse', widthMode: 'match_parent', actionType: 'none' },
          { type: 'button', viewId: 'btnOpenLevels', label: 'Select Level', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_levels' },
          { type: 'button', viewId: 'btnOpenScores', label: 'High Scores', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_scores' },
          { type: 'button', viewId: 'btnShareScore', label: 'Share Score', widthMode: 'match_parent', actionType: 'share' },
          { type: 'button', viewId: 'btnOpenSettings', label: 'Settings', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
        ],
      },
      {
        name: 'Levels', layoutName: 'activity_levels', description: 'Choose and record level attempts.',
        components: [
          { type: 'toolbar', viewId: 'levelsToolbar', label: 'Levels', widthMode: 'match_parent', actionType: 'none' },
          { type: 'button', viewId: 'btnRecordRun', label: 'Save Level Run', widthMode: 'match_parent', actionType: 'add_record' },
          { type: 'list', viewId: 'levelsList', label: 'Unlocked Levels', widthMode: 'match_parent', actionType: 'none' },
        ],
      },
      {
        name: 'Scores', layoutName: 'activity_scores', description: 'Local leaderboard history.',
        components: [
          { type: 'toolbar', viewId: 'scoresToolbar', label: 'High Scores', widthMode: 'match_parent', actionType: 'none' },
          { type: 'list', viewId: 'scoresList', label: 'Best Scores', widthMode: 'match_parent', actionType: 'none' },
        ],
      },
      {
        name: 'Settings', layoutName: 'activity_settings', description: 'Audio and theme options.',
        components: [
          { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
          { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
        ],
      },
    ],
    tables: [
      {
        name: 'GameScoreRecord', tableName: 'game_scores',
        columns: [
          { name: 'id', type: 'Long', isPrimary: true, nullable: false },
          { name: 'playerName', type: 'String', isPrimary: false, nullable: false },
          { name: 'levelName', type: 'String', isPrimary: false, nullable: false },
          { name: 'score', type: 'Long', isPrimary: false, nullable: false },
        ],
      },
    ],
    workflows: [
      { trigger: 'Tap High Scores', action: 'View local Room leaderboard.', targetScreen: 'Scores' },
    ],
  };
}

function detectDomainBlueprint(command: string): DomainBlueprint | null {
  const lower = command.toLowerCase();

  if (
    /(mp3|audio|wav|song|voice|ringtone|gana|gaana|geet|music).*(cut|cutter|trim|join|joiner|joinner|merge|edit|editor|studio|mix|mixer|kaat|kat|jod|jodne|bana)/.test(lower) ||
    /(cut|cutter|trim|join|joiner|joinner|merge|edit|editor|kaat|kat|jod|jodne).*(mp3|audio|wav|song|voice|ringtone|gana|gaana|geet|music)/.test(lower)
  ) {
    return buildAudioEditorBlueprint(false);
  }
  if (/music|audio player|mp3 player|podcast|equalizer/.test(lower)) {
    return buildAudioEditorBlueprint(true);
  }
  if (/video.*(edit|editor|cut|trim|merge|maker)|reel maker/.test(lower)) {
    return buildGenericDomainBlueprint('video');
  }
  if (/video player|movie player|mkv player|mp4 player|subtitle player/.test(lower)) {
    return buildExtendedDomainBlueprint('video-player');
  }
  if (/(image|photo|pic).*(edit|editor|crop|resize|filter)/.test(lower)) {
    return buildGenericDomainBlueprint('image');
  }
  if (/pdf|merge.*pdf|split.*pdf|document.*tool|pdf reader/.test(lower)) {
    return buildGenericDomainBlueprint('pdf');
  }
  if (/file manager|file explorer|folder browser|storage manager/.test(lower)) {
    return buildGenericDomainBlueprint('file-manager');
  }
  if (/code editor|coding ide|\bide\b|syntax highlight|text editor.*code/.test(lower)) {
    return buildGenericDomainBlueprint('code-editor');
  }
  if (/browser|web browser|tabs.*download|bookmark/.test(lower)) {
    return buildExtendedDomainBlueprint('browser');
  }
  if (/e-?commerce|shopping|store|cart|catalog|online shop|marketplace/.test(lower)) {
    return buildExtendedDomainBlueprint('ecommerce');
  }
  if (/education|learning|course|lesson|quiz|lms|study app/.test(lower)) {
    return buildExtendedDomainBlueprint('education');
  }
  if (/\bgame\b|arcade|puzzle|leaderboard|multiplayer game/.test(lower)) {
    return buildExtendedDomainBlueprint('game');
  }
  return null;
}

function detectBlueprintForCategory(category?: string): DomainBlueprint | null {
  const cat = (category || '').toLowerCase().trim();
  if (cat === 'audio-editor') return buildAudioEditorBlueprint(false);
  if (cat === 'music-player') return buildAudioEditorBlueprint(true);
  if (cat === 'video-editor') return buildGenericDomainBlueprint('video');
  if (cat === 'video-player') return buildExtendedDomainBlueprint('video-player');
  if (cat === 'image-editor') return buildGenericDomainBlueprint('image');
  if (cat === 'pdf-editor') return buildGenericDomainBlueprint('pdf');
  if (cat === 'file-manager') return buildGenericDomainBlueprint('file-manager');
  if (cat === 'code-editor') return buildGenericDomainBlueprint('code-editor');
  if (cat === 'browser') return buildExtendedDomainBlueprint('browser');
  if (cat === 'ecommerce') return buildExtendedDomainBlueprint('ecommerce');
  if (cat === 'education') return buildExtendedDomainBlueprint('education');
  if (cat === 'game-studio') return buildExtendedDomainBlueprint('game');
  return null;
}

function isGenericDashboardStub(screens: AndroidProject['screens']): boolean {
  if (!screens || screens.length === 0) return true;
  return screens.some((s) =>
    s.components.some(
      (c) =>
        c.viewId === 'dashboardStats' ||
        c.hint === 'Tap to open dedicated section' ||
        /Tools:\s*\d+\s*\|\s*Offline:\s*Ready/i.test(c.label)
    )
  );
}

function inferAppIdentity(command: string, features: string[]): {
  name: string;
  primaryColor: string;
  secondaryColor: string;
  entityName: string;
  tableName: string;
  plugins: PluginId[];
  category: string;
} {
  const lower = command.toLowerCase();
  const plugins = new Set<PluginId>(['room']);

  if (/camera|qr|scan|photo|ocr|document scan/.test(lower)) plugins.add('camerax');
  if (/notif|remind|alert|alarm|schedule/.test(lower)) plugins.add('notifications');
  if (/audio|music|mp3|video|player|media|song|voice/.test(lower)) plugins.add('media3');
  if (/gps|map|location|track|distance|route/.test(lower)) plugins.add('gps');
  if (/bluetooth|printer|thermal|ble|device/.test(lower)) plugins.add('bluetooth');
  if (/lock|pin|fingerprint|biometric|password|secure/.test(lower)) plugins.add('biometrics');
  if (/step|sensor|compass|gyro|accel/.test(lower)) plugins.add('sensors');

  if (/attendance|present|absent|student|class|roll/.test(lower)) {
    return { name: 'Attendance Register', primaryColor: '#0D9488', secondaryColor: '#1E293B', entityName: 'AttendanceEntry', tableName: 'attendance_entries', plugins: Array.from(plugins), category: 'productivity' };
  }
  if (/expense|income|budget|hisab|khata|money|wallet|billing|invoice/.test(lower)) {
    return { name: 'Smart Expense Tracker', primaryColor: '#047857', secondaryColor: '#334155', entityName: 'TransactionRecord', tableName: 'transactions', plugins: Array.from(plugins), category: 'finance' };
  }
  if (/note|todo|task|diary|journal|checklist/.test(lower)) {
    return { name: 'Offline Notes Studio', primaryColor: '#1D4ED8', secondaryColor: '#334155', entityName: 'NoteEntry', tableName: 'notes', plugins: Array.from(plugins), category: 'productivity' };
  }
  if (/qr|barcode|scanner/.test(lower)) {
    plugins.add('camerax');
    return { name: 'QR Scanner Toolkit', primaryColor: '#0E7490', secondaryColor: '#1E293B', entityName: 'ScanHistory', tableName: 'scan_history', plugins: Array.from(plugins), category: 'utility' };
  }
  if (/habit|fitness|workout|health|water/.test(lower)) {
    plugins.add('notifications');
    return { name: 'Daily Habit Tracker', primaryColor: '#0D9488', secondaryColor: '#334155', entityName: 'HabitLog', tableName: 'habit_logs', plugins: Array.from(plugins), category: 'health' };
  }

  const cleaned = command
    .replace(/^(ek|make|create|build|banao|banaao|i want|please)\s+/i, '')
    .replace(/\b(app|apk|android|offline|simple|standalone|banao|banaao|jisme|ho|karo|with)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const derived = titleCase(cleaned) || titleCase(features[0] || 'Custom Android App');
  const appName = derived.length > 28 ? `${derived.slice(0, 26).trim()}` : derived;
  return {
    name: appName || 'Custom Android App',
    primaryColor: '#0D9488',
    secondaryColor: '#334155',
    entityName: `${toPascalCase(appName, 'App')}Record`,
    tableName: `${toSnakeCase(appName, 'app')}_records`,
    plugins: Array.from(plugins),
    category: 'custom-utility',
  };
}

export function buildLocalAgentResponse(
  command: string,
  mode: 'create' | 'modify',
  language: CodeLanguage,
  activeProject: AndroidProject | null
): AgentApiPayload {
  const userFeatures = extractRequestedFeatures(command);
  const isModify = mode === 'modify' && activeProject !== null;
  const blueprint =
    detectDomainBlueprint(command) ||
    (isModify
      ? detectBlueprintForCategory(activeProject.domainCategory) ||
        detectDomainBlueprint(`${activeProject.name} ${activeProject.summary || ''}`)
      : null);

  if (blueprint) {
    const appName = isModify ? activeProject.name : blueprint.name;
    const packageName = isModify ? activeProject.packageName : `com.nicefactory.${toSafeSlug(blueprint.name)}`;
    const primaryColor = isModify ? activeProject.primaryColor || blueprint.primaryColor : blueprint.primaryColor;
    const secondaryColor = isModify ? activeProject.secondaryColor || blueprint.secondaryColor : blueprint.secondaryColor;
    const mergedPlugins = Array.from(
      new Set<PluginId>([...blueprint.plugins, ...(isModify ? activeProject.plugins || [] : [])])
    );
    const mergedFeatures = Array.from(
      new Set([...blueprint.features, ...(isModify ? activeProject.features || [] : []), ...userFeatures])
    ).slice(0, 20);
    const wasStub = isModify && isGenericDashboardStub(activeProject.screens);
    const effectiveLang: CodeLanguage = isModify ? activeProject.language : language;

    return {
      source: 'local',
      actionTaken: isModify
        ? wasStub
          ? `Replaced generic dashboard stub in ${appName} with real ${blueprint.screens.length}-screen ${blueprint.name} workspace & native tools.`
          : `Updated ${appName} (${effectiveLang === 'kotlin' ? 'Kotlin' : 'Java'}) while keeping all ${blueprint.screens.length} real native screens and tools intact.`
        : `Analyzed domain requirements and generated ${blueprint.name} (${language === 'kotlin' ? 'Kotlin' : 'Java'}) with ${blueprint.screens.length} organized sections.`,
      agentSteps: [
        `${isModify ? 'Matched existing/requested' : 'Auto-identified'} domain: ${blueprint.category} (${blueprint.screens.length} section-wise screens).`,
        `Configured SAF Internal/SD storage strategy & version-scoped Android permissions.`,
        `Wired real Material 3 navigation, Room SQLite (${blueprint.tables.length} table), and native helper classes.`,
        `Enabled ${mergedPlugins.length} native plugin(s): ${mergedPlugins.join(', ')}.`,
        `Added JUnit verification test & honest known limitations report.`,
      ],
      spec: {
        name: appName,
        packageName,
        summary: blueprint.summary,
        minSdk: 24,
        targetSdk: 35,
        primaryColor,
        secondaryColor,
        navigationType: blueprint.navigationType,
        domainCategory: blueprint.category,
        storageStrategy: blueprint.storageStrategy,
        deviceCompatibility: blueprint.deviceCompatibility,
        permissionNotes: blueprint.permissionNotes,
        dependenciesRationale: blueprint.dependenciesRationale,
        knownLimitations: blueprint.knownLimitations,
        toolsIncluded: blueprint.toolsIncluded,
        sampleItems: blueprint.sampleItems,
        features: mergedFeatures,
        architectureNotes: blueprint.architectureNotes,
        plugins: mergedPlugins,
        screens: blueprint.screens,
        tables: blueprint.tables,
        workflows: blueprint.workflows,
      },
    };
  }

  const identity = inferAppIdentity(command, userFeatures);
  const appName = isModify ? activeProject.name : identity.name;
  const packageName = isModify ? activeProject.packageName : `com.nicefactory.${toSafeSlug(appName)}`;
  const primaryColor = isModify ? activeProject.primaryColor : identity.primaryColor;
  const secondaryColor = isModify ? activeProject.secondaryColor || identity.secondaryColor : identity.secondaryColor;

  // Preserve real existing screens in modify mode instead of overwriting them with generic tool cards
  if (isModify && !isGenericDashboardStub(activeProject.screens)) {
    const mergedFeatures = Array.from(
      new Set([...(activeProject.features || []), ...userFeatures])
    ).slice(0, 20);
    const mergedPlugins = Array.from(new Set<PluginId>([...(activeProject.plugins || []), ...identity.plugins]));
    return {
      source: 'local',
      actionTaken: `Preserved existing ${activeProject.screens.length} screen(s) in ${appName} and recorded ${userFeatures.length} requested update(s).`,
      agentSteps: [
        `Preserved existing real screens, tables, and navigation in ${appName}.`,
        `Merged ${userFeatures.length} requested feature note(s) and ${mergedPlugins.length} plugin(s).`,
        `Avoided overwriting custom screens with generic dashboard cards.`,
      ],
      spec: {
        name: appName,
        packageName,
        summary: activeProject.summary,
        minSdk: activeProject.minSdk || 24,
        targetSdk: activeProject.targetSdk || 35,
        primaryColor,
        secondaryColor,
        navigationType: activeProject.navigationType || 'bottom_nav',
        domainCategory: activeProject.domainCategory || identity.category,
        storageStrategy: activeProject.storageStrategy,
        deviceCompatibility: activeProject.deviceCompatibility,
        permissionNotes: activeProject.permissionNotes,
        dependenciesRationale: activeProject.dependenciesRationale,
        knownLimitations: activeProject.knownLimitations,
        toolsIncluded: activeProject.toolsIncluded,
        sampleItems: activeProject.sampleItems,
        features: mergedFeatures,
        architectureNotes: activeProject.architectureNotes,
        plugins: mergedPlugins,
        screens: activeProject.screens.map((s) => ({
          name: s.name,
          layoutName: s.layoutName,
          description: s.description,
          components: s.components.map((c) => ({
            type: c.type,
            viewId: c.viewId,
            label: c.label,
            hint: c.hint,
            widthMode: c.widthMode,
            actionType: c.actionType,
            actionTarget: c.actionTarget,
          })),
        })),
        tables: activeProject.tables,
        workflows: activeProject.workflows,
      },
    };
  }

  const mergedTools = Array.from(
    new Set([...(isModify ? activeProject.toolsIncluded || [] : []), ...userFeatures.map((f) => f.slice(0, 60))])
  ).slice(0, 16);

  const mergedFeatures = Array.from(
    new Set([...(isModify ? activeProject.features || [] : []), ...userFeatures])
  ).slice(0, 20);

  const plugins = Array.from(new Set<PluginId>([...(isModify ? activeProject.plugins : []), ...identity.plugins]));

  const toolScreens: ScreenDraft[] = mergedTools.slice(0, 3).map((toolLabel, idx) => {
    const cleanTitle = titleCase(toolLabel.replace(/\(.*?\)/g, '').trim()) || `Tool ${idx + 1}`;
    const shortTitle = cleanTitle.slice(0, 24);
    const layoutName = `activity_${toSnakeCase(shortTitle, `tool_${idx + 1}`)}`;
    return {
      name: shortTitle,
      layoutName,
      description: `Dedicated section for: ${toolLabel}`,
      components: [
        { type: 'toolbar', viewId: `topBarTool${idx + 1}`, label: shortTitle, widthMode: 'match_parent', actionType: 'none' },
        { type: 'card', viewId: `toolSummaryCard${idx + 1}`, label: toolLabel, hint: 'Configured for offline Material 3 execution', widthMode: 'match_parent', actionType: 'none' },
        { type: 'input', viewId: `toolInput${idx + 1}`, label: 'Input / notes / parameters', hint: 'Enter details', widthMode: 'match_parent', actionType: 'none' },
        { type: 'button', viewId: `btnRunTool${idx + 1}`, label: `Save ${shortTitle} Entry`, widthMode: 'match_parent', actionType: 'add_record' },
        { type: 'list', viewId: `listToolHistory${idx + 1}`, label: 'Saved items', widthMode: 'match_parent', actionType: 'none' },
      ],
    };
  });

  const settingsScreen: ScreenDraft = {
    name: 'Settings',
    layoutName: 'activity_settings',
    description: 'Day/Night theme toggle and app info.',
    components: [
      { type: 'toolbar', viewId: 'settingsToolbar', label: 'Settings', widthMode: 'match_parent', actionType: 'none' },
      { type: 'switch', viewId: 'switchDarkMode', label: 'Night Mode / Dark Theme', widthMode: 'match_parent', actionType: 'toggle_theme' },
      { type: 'button', viewId: 'btnShareApp', label: 'Share App Info', widthMode: 'match_parent', actionType: 'share' },
    ],
  };

  const mainScreen: ScreenDraft = {
    name: 'Home',
    layoutName: 'activity_main',
    description: `Main section-wise dashboard for ${appName}.`,
    components: [
      { type: 'toolbar', viewId: 'topAppBar', label: appName, widthMode: 'match_parent', actionType: 'none' },
      { type: 'stat_row', viewId: 'homeSummaryStats', label: `Sections: ${toolScreens.length + 1} | Mode: Local | Saved: 0`, widthMode: 'match_parent', actionType: 'none' },
      { type: 'input', viewId: 'searchToolsInput', label: 'Search saved records', hint: 'Search...', widthMode: 'match_parent', actionType: 'search' },
      ...mergedTools.slice(0, 5).map((tool, i) => ({
        type: 'card' as ComponentType,
        viewId: `toolCard${i + 1}`,
        label: tool,
        hint: i < toolScreens.length ? 'Open section' : 'Add entry',
        widthMode: 'match_parent' as const,
        actionType: (i < toolScreens.length ? 'navigate' : 'add_record') as ComponentAction,
        actionTarget: i < toolScreens.length ? toolScreens[i].layoutName : undefined,
      })),
      { type: 'card', viewId: 'navSettingsCard', label: 'Settings', hint: 'Day/Night theme & app info', widthMode: 'match_parent', actionType: 'navigate', actionTarget: 'activity_settings' },
      { type: 'list', viewId: 'recentRecordsList', label: 'Saved history & records', widthMode: 'match_parent', actionType: 'none' },
      { type: 'fab', viewId: 'fabPrimaryAction', label: 'Add Entry', widthMode: 'wrap_content', actionType: 'add_record' },
    ],
  };

  const screens = [mainScreen, ...toolScreens, settingsScreen];
  const tables: TableDraft[] = [
    {
      name: identity.entityName,
      tableName: identity.tableName,
      columns: [
        { name: 'id', type: 'Long', isPrimary: true, nullable: false },
        { name: 'title', type: 'String', isPrimary: false, nullable: false },
        { name: 'toolName', type: 'String', isPrimary: false, nullable: false },
        { name: 'createdAt', type: 'Long', isPrimary: false, nullable: false },
      ],
    },
  ];
  const workflows: WorkflowDraft[] = mergedTools.slice(0, 5).map((tool, idx) => ({
    trigger: `Tap "${tool.slice(0, 32)}"`,
    action: idx < toolScreens.length ? `Navigate to ${toolScreens[idx].name} section.` : 'Open add dialog and store entry locally.',
    targetScreen: idx < toolScreens.length ? toolScreens[idx].name : 'Home',
    usesPlugin: 'room',
  }));

  return {
    source: 'local',
    actionTaken: isModify
      ? `Updated ${appName} with ${userFeatures.length} requested change(s).`
      : `Generated ${appName} (${language === 'kotlin' ? 'Kotlin' : 'Java'}) with ${screens.length} organized screens.`,
    agentSteps: [
      `Analyzed ${userFeatures.length} feature requirement(s) and assigned category "${identity.category}".`,
      `Built ${screens.length} section-wise screen(s) with dedicated Settings screen.`,
      `Configured Room SQLite schema (${tables.length} table) and Material 3 Day/Night theme.`,
      `Enabled ${plugins.length} native Android plugin(s): ${plugins.join(', ')}.`,
      `Added JUnit verification test & quality audit metadata.`,
    ],
    spec: {
      name: appName,
      packageName,
      summary: `Offline-first native Android app built with ${mergedTools.length} requested tool(s) and clean section navigation.`,
      minSdk: 24,
      targetSdk: 35,
      primaryColor,
      secondaryColor,
      navigationType: screens.length > 1 ? 'bottom_nav' : 'single',
      domainCategory: identity.category,
      storageStrategy: 'Room SQLite local database plus Android Storage Access Framework (SAF) helper for optional file imports/exports.',
      deviceCompatibility: 'Android 7.0+ (minSdk 24, targetSdk 35). Lightweight ViewBinding layouts suitable for both budget and flagship phones.',
      permissionNotes: plugins.includes('notifications')
        ? [{ permission: 'android.permission.POST_NOTIFICATIONS', reason: 'Shows reminders/alerts on Android 13+.', minApi: 33 }]
        : [],
      dependenciesRationale: [
        { library: 'androidx.room:room-runtime:2.6.1', purpose: 'Offline SQLite storage.' },
        { library: 'com.google.android.material:material:1.12.0', purpose: 'Material 3 Day/Night UI.' },
        { library: 'junit:junit:4.13.2', purpose: 'Gradle unit testing.' },
      ],
      knownLimitations: [
        'Generated using the on-device fallback engine; configure GEMINI_API_KEY on your server for deeper custom AI architecture.',
        'Domain-specific hardware features and runtime permissions must be tested on a real Android device.',
      ],
      toolsIncluded: mergedTools,
      sampleItems: mergedTools.slice(0, 5),
      features: mergedFeatures,
      architectureNotes: [
        'Section-wise screens keep the Home screen uncluttered.',
        'Includes PermissionHelper.kt and AppVerificationTest.kt.',
      ],
      plugins,
      screens,
      tables,
      workflows,
    },
  };
}

export function buildLocalDesignResponse(
  prompt: string,
  screenName: string,
  existingPrimaryColor: string
) {
  const items = extractRequestedFeatures(prompt).slice(0, 6);
  return {
    primaryColor: existingPrimaryColor || '#0D9488',
    summary: `Updated ${screenName} layout on-device with ${items.length} requested element(s).`,
    components: [
      { type: 'toolbar' as ComponentType, viewId: 'topAppBar', label: screenName, widthMode: 'match_parent' as const },
      { type: 'input' as ComponentType, viewId: 'searchInput', label: 'Search or enter value', hint: 'Type here...', widthMode: 'match_parent' as const },
      ...items.map((item, i) => ({
        type: (i === items.length - 1 ? 'button' : 'card') as ComponentType,
        viewId: `itemView${i + 1}`,
        label: item.slice(0, 48),
        widthMode: 'match_parent' as const,
      })),
      { type: 'list' as ComponentType, viewId: 'recordsList', label: 'Saved items', widthMode: 'match_parent' as const },
    ],
  };
}

export function buildLocalRepairResponse(
  errorLog: string,
  filePath: string,
  fileContent: string
): RepairProposal {
  const lower = errorLog.toLowerCase();
  let errorCategory = 'Gradle / Android Build Issue';
  let rootCause = 'Could not reach the cloud AI repair service while offline inside the APK.';
  const verifyCommand = './gradlew testDebugUnitTest assembleDebug --stacktrace';
  const recommendedSteps = [
    'Verify JDK 17 and Android SDK 35 are installed in your CI workflow.',
    'Run Gradle with --stacktrace to confirm the exact failing module or import.',
  ];

  if (lower.includes("package 'tools'") || lower.includes('sdkmanager')) {
    errorCategory = 'Android SDK Setup';
    rootCause = 'Legacy Android SDK "tools" package was removed in newer command-line tools.';
    recommendedSteps.unshift('Replace legacy "tools" with "platform-tools platforms;android-35 build-tools;35.0.0" in setup-android@v4.');
  } else if (lower.includes('unresolved reference') || lower.includes('cannot find symbol')) {
    errorCategory = 'Missing Import or View ID';
    rootCause = 'A Kotlin/Java reference or XML view ID does not match the generated layout.';
    recommendedSteps.unshift('Check that every view ID exists inside the matching res/layout XML file.');
  }

  return {
    errorCategory,
    rootCause,
    impactCheck: 'No automatic code changes were written while offline.',
    recommendedSteps,
    targetFile: filePath,
    patchedContent: fileContent,
    patchSummary: 'Offline diagnostic generated. Connect to the web workspace for AI-generated code patches.',
    verifyCommand,
  };
}
