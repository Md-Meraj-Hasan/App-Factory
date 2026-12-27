import { ThemePreference } from '../ui/designTokens';

export type ChatAiMode =
  | 'apk-create'
  | 'apk-update'
  | 'apk-fix'
  | 'offline';

export interface ChatAttachmentMeta {
  id: string;
  name: string;
  size: number;
  kind: 'image' | 'document' | 'code';
  previewUrl?: string;
  textPreview?: string;
  /** Transient in-memory fields for multimodal Gemini inspection (never persisted to localStorage). */
  mimeType?: string;
  base64?: string;
  unsupportedReason?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  mode?: ChatAiMode;
  modelLabel?: string;
  source?: 'cloud' | 'local' | 'tool';
  toolId?: string;
  projectId?: string | null;
  projectAction?: 'created' | 'updated' | 'fixed';
  diagnosis?: string;
  appliedPatches?: Array<{ path: string; reason: string }>;
  screenshotsAnalyzed?: number;
  attachments?: ChatAttachmentMeta[];
  codeFiles?: Array<{ path: string; language: string; content: string }>;
  error?: boolean;
  stopped?: boolean;
}

export type AgentTaskStatus = 'running' | 'completed' | 'failed' | 'stopped' | 'interrupted';

export interface AgentTaskCheckpoint {
  id: string;
  status: AgentTaskStatus;
  mode: ChatAiMode;
  prompt: string;
  projectId: string | null;
  attachmentCount: number;
  startedAt: string;
  updatedAt: string;
}

export interface ChatConversation {
  id: string;
  title: string;
  projectId: string | null;
  messages: ChatMessage[];
  pinned: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  agentTaskCheckpoint?: AgentTaskCheckpoint;
}

export interface AppSettings {
  theme: ThemePreference;
  compactMode: boolean;
  defaultAiMode: ChatAiMode;
  selectedModelId: string;
  sendOnEnter: boolean;
  notificationsEnabled: boolean;
  autoCleanupTempFiles: boolean;
}

export const CHAT_CONVERSATIONS_KEY = 'naf_chat_conversations_v1';
export const CHAT_ACTIVE_ID_KEY = 'naf_chat_active_id_v1';
export const APP_SETTINGS_KEY = 'naf_app_settings_v1';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'dark',
  compactMode: false,
  defaultAiMode: 'apk-create',
  selectedModelId: 'auto',
  sendOnEnter: true,
  notificationsEnabled: true,
  autoCleanupTempFiles: true,
};

function normalizeAiMode(raw: unknown): ChatAiMode {
  if (raw === 'apk-create' || raw === 'apk-update' || raw === 'apk-fix' || raw === 'offline') {
    return raw;
  }
  if (raw === 'debugging') return 'apk-fix';
  return 'apk-create';
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(APP_SETTINGS_KEY);
    if (!raw) {
      // Preserve legacy theme preference if present
      const legacyTheme = localStorage.getItem('nice_app_factory_theme_v1');
      if (legacyTheme === 'light' || legacyTheme === 'dark') {
        return { ...DEFAULT_APP_SETTINGS, theme: legacyTheme };
      }
      return DEFAULT_APP_SETTINGS;
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      defaultAiMode: normalizeAiMode(parsed.defaultAiMode),
      theme:
        parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system'
          ? parsed.theme
          : DEFAULT_APP_SETTINGS.theme,
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveAppSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(settings));
    if (settings.theme === 'light' || settings.theme === 'dark') {
      localStorage.setItem('nice_app_factory_theme_v1', settings.theme);
    }
  } catch {
    // Ignore storage errors
  }
}

export function createConversation(projectId: string | null = null, title = 'New chat'): ChatConversation {
  const now = new Date().toISOString();
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    projectId,
    messages: [],
    pinned: false,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function recoverAgentTaskCheckpoint(
  checkpoint: AgentTaskCheckpoint | undefined
): AgentTaskCheckpoint | undefined {
  if (!checkpoint || checkpoint.status !== 'running') return checkpoint;
  return {
    ...checkpoint,
    status: 'interrupted',
    updatedAt: new Date().toISOString(),
  };
}

export function loadConversations(): ChatConversation[] {
  try {
    const raw = localStorage.getItem(CHAT_CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((c: ChatConversation) => ({
      ...c,
      messages: Array.isArray(c.messages) ? c.messages : [],
      pinned: Boolean(c.pinned),
      archived: Boolean(c.archived),
      projectId: c.projectId || null,
      agentTaskCheckpoint: recoverAgentTaskCheckpoint(c.agentTaskCheckpoint),
    }));
  } catch {
    return [];
  }
}

export function saveConversations(conversations: ChatConversation[]): void {
  try {
    // Strip transient blob preview URLs and raw base64 screenshots before persisting to localStorage
    const sanitized = conversations.slice(0, 150).map((c) => ({
      ...c,
      messages: c.messages.map((m) =>
        m.attachments
          ? {
              ...m,
              attachments: m.attachments.map(
                ({ previewUrl: _dropUrl, base64: _dropB64, ...rest }) => rest
              ),
            }
          : m
      ),
    }));
    localStorage.setItem(CHAT_CONVERSATIONS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }
}

export function deriveConversationTitle(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return 'New chat';
  return clean.length > 48 ? `${clean.slice(0, 48).trim()}…` : clean;
}

export type HistoryGroupKey = 'Pinned' | 'Today' | 'Yesterday' | 'Previous 7 days' | 'Older';

export function groupConversationsByDate(
  conversations: ChatConversation[],
  nowMs = Date.now()
): Array<{ group: HistoryGroupKey; items: ChatConversation[] }> {
  const groups: Record<HistoryGroupKey, ChatConversation[]> = {
    Pinned: [],
    Today: [],
    Yesterday: [],
    'Previous 7 days': [],
    Older: [],
  };

  const startOfToday = new Date(nowMs);
  startOfToday.setHours(0, 0, 0, 0);
  const todayStart = startOfToday.getTime();
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  const weekStart = todayStart - 7 * 24 * 60 * 60 * 1000;

  const sorted = [...conversations]
    .filter((c) => !c.archived)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  for (const conv of sorted) {
    if (conv.pinned) {
      groups.Pinned.push(conv);
      continue;
    }
    const ts = new Date(conv.updatedAt).getTime();
    if (ts >= todayStart) groups.Today.push(conv);
    else if (ts >= yesterdayStart) groups.Yesterday.push(conv);
    else if (ts >= weekStart) groups['Previous 7 days'].push(conv);
    else groups.Older.push(conv);
  }

  return (['Pinned', 'Today', 'Yesterday', 'Previous 7 days', 'Older'] as HistoryGroupKey[])
    .filter((k) => groups[k].length > 0)
    .map((group) => ({ group, items: groups[group] }));
}

export function searchConversations(
  conversations: ChatConversation[],
  query: string,
  includeArchived = false
): ChatConversation[] {
  const q = query.trim().toLowerCase();
  return conversations.filter((c) => {
    if (!includeArchived && c.archived) return false;
    if (!q) return true;
    if (c.title.toLowerCase().includes(q)) return true;
    return c.messages.some((m) => m.content.toLowerCase().includes(q));
  });
}

export const AI_MODE_OPTIONS: Array<{
  id: ChatAiMode;
  label: string;
  description: string;
}> = [
  {
    id: 'apk-create',
    label: 'Create APK',
    description: 'Build a brand-new standalone Android APK project from text or UI screenshot.',
  },
  {
    id: 'apk-update',
    label: 'Update APK',
    description: 'Update screens, features, tools, colors, or logic of the active APK project.',
  },
  {
    id: 'apk-fix',
    label: 'Fix from Screenshot',
    description: 'Analyze error, GUI, tool, or logic screenshots & logs and apply real fixes.',
  },
  {
    id: 'offline',
    label: 'Offline Engine',
    description: 'Strictly local APK generator (zero cloud calls; no screenshot vision).',
  },
];
