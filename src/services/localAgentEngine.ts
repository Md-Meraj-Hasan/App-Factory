import {
  AndroidProject,
  CodeLanguage,
  ComponentAction,
  ComponentType,
  PluginId,
  RepairProposal,
} from '../types/factory';

export interface AgentApiPayload {
  actionTaken: string;
  agentSteps: string[];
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
    return numbered.slice(0, 14);
  }

  // Try comma / "aur" / "and" splitting for single-line prompts
  const segments = normalized
    .split(/(?:,|;|\band\b|\baur\b)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4 && s.length <= 120);

  if (segments.length >= 2) {
    return segments.slice(0, 10);
  }

  return [normalized.slice(0, 120)];
}

function inferAppIdentity(command: string, features: string[]): {
  name: string;
  primaryColor: string;
  secondaryColor: string;
  entityName: string;
  tableName: string;
  plugins: PluginId[];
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

  if (/pdf|merge|split|crop|page size|jpg|png/.test(lower)) {
    return {
      name: 'PDF Toolkit Pro',
      primaryColor: '#0F766E',
      secondaryColor: '#334155',
      entityName: 'PdfJobRecord',
      tableName: 'pdf_jobs',
      plugins: Array.from(plugins),
    };
  }
  if (/attendance|present|absent|student|class|roll/.test(lower)) {
    return {
      name: 'Attendance Register',
      primaryColor: '#0D9488',
      secondaryColor: '#1E293B',
      entityName: 'AttendanceEntry',
      tableName: 'attendance_entries',
      plugins: Array.from(plugins),
    };
  }
  if (/expense|income|budget|hisab|khata|money|wallet|billing|invoice/.test(lower)) {
    return {
      name: 'Smart Expense Tracker',
      primaryColor: '#047857',
      secondaryColor: '#334155',
      entityName: 'TransactionRecord',
      tableName: 'transactions',
      plugins: Array.from(plugins),
    };
  }
  if (/note|todo|task|diary|journal|checklist/.test(lower)) {
    return {
      name: 'Offline Notes Studio',
      primaryColor: '#1D4ED8',
      secondaryColor: '#334155',
      entityName: 'NoteEntry',
      tableName: 'notes',
      plugins: Array.from(plugins),
    };
  }
  if (/qr|barcode|scanner/.test(lower)) {
    plugins.add('camerax');
    return {
      name: 'QR Scanner Toolkit',
      primaryColor: '#0E7490',
      secondaryColor: '#1E293B',
      entityName: 'ScanHistory',
      tableName: 'scan_history',
      plugins: Array.from(plugins),
    };
  }
  if (/music|audio|player|mp3|podcast/.test(lower)) {
    plugins.add('media3');
    return {
      name: 'Offline Media Player',
      primaryColor: '#4F46E5',
      secondaryColor: '#1E293B',
      entityName: 'MediaTrack',
      tableName: 'media_tracks',
      plugins: Array.from(plugins),
    };
  }
  if (/habit|fitness|workout|health|water/.test(lower)) {
    plugins.add('notifications');
    return {
      name: 'Daily Habit Tracker',
      primaryColor: '#0D9488',
      secondaryColor: '#334155',
      entityName: 'HabitLog',
      tableName: 'habit_logs',
      plugins: Array.from(plugins),
    };
  }

  // Derive concise title from first meaningful words of prompt
  const cleaned = command
    .replace(/^(ek|make|create|build|banao|banaao|i want|please)\s+/i, '')
    .replace(/\b(app|apk|android|offline|simple|standalone|banao|banaao|jisme|ho|karo|with)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const derived = titleCase(cleaned) || titleCase(features[0] || 'Custom Android App');
  const appName = derived.length > 28 ? `${derived.slice(0, 26).trim()}` : derived;
  const entityName = `${toPascalCase(appName, 'App')}Record`;
  return {
    name: appName || 'Custom Android App',
    primaryColor: '#0D9488',
    secondaryColor: '#334155',
    entityName,
    tableName: `${toSnakeCase(appName, 'app')}_records`,
    plugins: Array.from(plugins),
  };
}

export function buildLocalAgentResponse(
  command: string,
  mode: 'create' | 'modify',
  language: CodeLanguage,
  activeProject: AndroidProject | null
): AgentApiPayload {
  const features = extractRequestedFeatures(command);
  const identity = inferAppIdentity(command, features);

  const isModify = mode === 'modify' && activeProject !== null;
  const appName = isModify ? activeProject.name : identity.name;
  const packageName = isModify
    ? activeProject.packageName
    : `com.nicefactory.${toSafeSlug(appName)}`;
  const primaryColor = isModify ? activeProject.primaryColor : identity.primaryColor;
  const secondaryColor = isModify
    ? activeProject.secondaryColor || identity.secondaryColor
    : identity.secondaryColor;

  const mergedTools = Array.from(
    new Set([
      ...(isModify ? activeProject.toolsIncluded || [] : []),
      ...features.map((f) => f.slice(0, 60)),
    ])
  ).slice(0, 16);

  const mergedFeatures = Array.from(
    new Set([...(isModify ? activeProject.features || [] : []), ...features])
  ).slice(0, 18);

  const plugins = Array.from(
    new Set<PluginId>([
      ...(isModify ? activeProject.plugins : []),
      ...identity.plugins,
    ])
  );

  // Build home screen + up to 3 focused tool screens for multi-feature apps
  const toolScreens = mergedTools.slice(0, 3).map((toolLabel, idx) => {
    const cleanTitle = titleCase(toolLabel.replace(/\(.*?\)/g, '').trim()) || `Tool ${idx + 1}`;
    const shortTitle = cleanTitle.slice(0, 26);
    const layoutName = `activity_${toSnakeCase(shortTitle, `tool_${idx + 1}`)}`;
    return {
      name: shortTitle,
      layoutName,
      description: `Dedicated workspace for: ${toolLabel}`,
      components: [
        {
          type: 'toolbar' as ComponentType,
          viewId: `topBarTool${idx + 1}`,
          label: shortTitle,
          widthMode: 'match_parent' as const,
          actionType: 'none' as ComponentAction,
        },
        {
          type: 'card' as ComponentType,
          viewId: `toolSummaryCard${idx + 1}`,
          label: toolLabel,
          widthMode: 'match_parent' as const,
          actionType: 'none' as ComponentAction,
        },
        {
          type: 'input' as ComponentType,
          viewId: `toolInput${idx + 1}`,
          label: 'Input options / range / query',
          hint: 'Enter parameters or file range',
          widthMode: 'match_parent' as const,
          actionType: 'none' as ComponentAction,
        },
        {
          type: 'chip_group' as ComponentType,
          viewId: `toolOptions${idx + 1}`,
          label: 'Quick Mode · Single File · Batch Mode',
          widthMode: 'match_parent' as const,
          actionType: 'filter' as ComponentAction,
        },
        {
          type: 'button' as ComponentType,
          viewId: `btnRunTool${idx + 1}`,
          label: `Run ${shortTitle}`,
          widthMode: 'match_parent' as const,
          actionType: 'add_record' as ComponentAction,
        },
        {
          type: 'list' as ComponentType,
          viewId: `listToolHistory${idx + 1}`,
          label: 'Recent outputs',
          widthMode: 'match_parent' as const,
          actionType: 'none' as ComponentAction,
        },
      ],
    };
  });

  const mainScreen = {
    name: `${appName} Home`,
    layoutName: 'activity_main',
    description: `Main Material 3 dashboard with all ${mergedTools.length} requested tools.`,
    components: [
      {
        type: 'toolbar' as ComponentType,
        viewId: 'topAppBar',
        label: appName,
        widthMode: 'match_parent' as const,
        actionType: 'none' as ComponentAction,
      },
      {
        type: 'stat_row' as ComponentType,
        viewId: 'dashboardStats',
        label: `${mergedTools.length} Tools · Offline Ready · ${language === 'kotlin' ? 'Kotlin' : 'Java'}`,
        widthMode: 'match_parent' as const,
        actionType: 'none' as ComponentAction,
      },
      {
        type: 'input' as ComponentType,
        viewId: 'searchToolsInput',
        label: 'Search tools or records',
        hint: 'Type to filter...',
        widthMode: 'match_parent' as const,
        actionType: 'search' as ComponentAction,
      },
      {
        type: 'chip_group' as ComponentType,
        viewId: 'toolFilterChips',
        label: 'All · Favorites · Recent',
        widthMode: 'match_parent' as const,
        actionType: 'filter' as ComponentAction,
      },
      ...mergedTools.slice(0, 6).map((tool, i) => ({
        type: 'card' as ComponentType,
        viewId: `toolCard${i + 1}`,
        label: tool,
        widthMode: 'match_parent' as const,
        actionType: (i < toolScreens.length ? 'navigate' : 'add_record') as ComponentAction,
        actionTarget: i < toolScreens.length ? toolScreens[i].layoutName : undefined,
      })),
      {
        type: 'switch' as ComponentType,
        viewId: 'switchDarkMode',
        label: 'Dark Theme',
        widthMode: 'match_parent' as const,
        actionType: 'toggle_theme' as ComponentAction,
      },
      {
        type: 'list' as ComponentType,
        viewId: 'recentRecordsList',
        label: 'Saved history & records',
        widthMode: 'match_parent' as const,
        actionType: 'none' as ComponentAction,
      },
      {
        type: 'fab' as ComponentType,
        viewId: 'fabPrimaryAction',
        label: 'New Action',
        widthMode: 'wrap_content' as const,
        actionType: 'add_record' as ComponentAction,
      },
    ],
  };

  const screens = [mainScreen, ...toolScreens];

  const tables = [
    {
      name: identity.entityName,
      tableName: identity.tableName,
      columns: [
        { name: 'id', type: 'Long' as const, isPrimary: true, nullable: false },
        { name: 'title', type: 'String' as const, isPrimary: false, nullable: false },
        { name: 'toolName', type: 'String' as const, isPrimary: false, nullable: false },
        { name: 'optionsJson', type: 'String' as const, isPrimary: false, nullable: true },
        { name: 'createdAt', type: 'Long' as const, isPrimary: false, nullable: false },
      ],
    },
  ];

  const workflows = mergedTools.slice(0, 6).map((tool, idx) => ({
    trigger: `Tap "${tool.slice(0, 32)}"`,
    action:
      idx < toolScreens.length
        ? `Open ${toolScreens[idx].name} screen and process user options locally.`
        : `Launch tool action dialog and save output entry to Room SQLite.`,
    targetScreen: idx < toolScreens.length ? toolScreens[idx].name : mainScreen.name,
    usesPlugin: plugins.includes('camerax') && /scan|qr|jpg|png|crop/i.test(tool) ? 'camerax' : 'room',
  }));

  return {
    source: 'local',
    actionTaken: isModify
      ? `Updated ${appName} on-device with ${features.length} requested change(s).`
      : `Generated standalone ${language === 'kotlin' ? 'Kotlin' : 'Java'} Android project on-device with ${mergedTools.length} requested tool(s).`,
    agentSteps: [
      `Parsed ${features.length} feature requirement(s) from your command.`,
      `Configured package ${packageName} (${language === 'kotlin' ? 'Kotlin' : 'Java'} + Material 3 XML).`,
      `Built ${screens.length} screen(s) and ${tables.length} Room SQLite table(s).`,
      `Enabled ${plugins.length} native Android plugin(s): ${plugins.join(', ')}.`,
      `Generated Gradle build config and GitHub Actions APK workflow.`,
    ],
    spec: {
      name: appName,
      packageName,
      summary: `Standalone native Android app built from your command with ${mergedTools.length} requested tool(s).`,
      minSdk: 24,
      targetSdk: 35,
      primaryColor,
      secondaryColor,
      navigationType: screens.length > 1 ? 'bottom_nav' : 'single',
      toolsIncluded: mergedTools,
      sampleItems: mergedTools.slice(0, 5),
      features: mergedFeatures,
      architectureNotes: [
        'Generated locally on-device (offline APK mode) — no backend server required.',
        'All requested features are wired as dedicated Material 3 cards, screens, and Room storage entries.',
        'Ready to export as a GitHub Actions buildable Android project ZIP.',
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
      {
        type: 'toolbar' as ComponentType,
        viewId: 'topAppBar',
        label: screenName,
        widthMode: 'match_parent' as const,
      },
      {
        type: 'input' as ComponentType,
        viewId: 'searchInput',
        label: 'Search or enter value',
        hint: 'Type here...',
        widthMode: 'match_parent' as const,
      },
      ...items.map((item, i) => ({
        type: (i === items.length - 1 ? 'button' : 'card') as ComponentType,
        viewId: `itemView${i + 1}`,
        label: item.slice(0, 48),
        widthMode: 'match_parent' as const,
      })),
      {
        type: 'list' as ComponentType,
        viewId: 'recordsList',
        label: 'Saved items',
        widthMode: 'match_parent' as const,
      },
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
  let verifyCommand = './gradlew assembleDebug --stacktrace';
  const recommendedSteps = [
    'Verify JDK 21 and Android SDK 35/36 are installed in your CI workflow.',
    'Run Gradle with --stacktrace to confirm the exact failing module or import.',
  ];

  if (lower.includes("package 'tools'") || lower.includes('sdkmanager')) {
    errorCategory = 'Android SDK Setup';
    rootCause = 'Legacy Android SDK "tools" package was removed in newer command-line tools.';
    recommendedSteps.unshift(
      'Replace legacy "tools" with "platform-tools platforms;android-36 build-tools;36.0.0" in setup-android@v4.'
    );
  } else if (lower.includes('unresolved reference') || lower.includes('cannot find symbol')) {
    errorCategory = 'Missing Import or View ID';
    rootCause = 'A Kotlin/Java reference or XML view ID does not match the generated layout.';
    recommendedSteps.unshift('Check that every findViewById ID exists inside the matching res/layout XML file.');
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
