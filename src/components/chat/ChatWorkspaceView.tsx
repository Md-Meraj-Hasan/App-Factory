import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AndroidProject, CodeLanguage } from '../../types/factory';
import {
  AI_MODE_OPTIONS,
  ChatAiMode,
  ChatAttachmentMeta,
  ChatConversation,
  ChatMessage,
} from '../../services/chatStore';
import {
  getApiJson,
  getApiUrl,
  isTransientFetchError,
  waitForForeground,
} from '../../services/aiClient';
import {
  AgentApiPayload,
  buildLocalAgentResponse,
} from '../../services/localAgentEngine';
import { generateProjectFiles } from '../../services/androidGenerator';
import { extractErrorDigest, parseDiagnosticLog } from '../../services/agentRepairService';
import {
  attachFileToTempSession,
  clearTempSessionAndVerify,
  createTempSessionId,
  markTempSessionForCleanupBeacon,
  TempAttachmentItem,
} from '../../services/tempAttachmentService';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import {
  FileOpenEntry,
  SafeMarkdownRenderer,
  UniversalFileViewer,
} from '../universal';
import { useCloudBuildWorkflow } from '../../hooks/useCloudBuildWorkflow';

interface ChatWorkspaceViewProps {
  conversation: ChatConversation;
  activeProject: AndroidProject | null;
  defaultAiMode: ChatAiMode;
  sendOnEnter: boolean;
  pendingFixLog?: string | null;
  onClearPendingFixLog?: () => void;
  onChangeMode: (mode: ChatAiMode) => void;
  onUpdateConversation: (next: ChatConversation) => void;
  onCreateProjectFromAgent: (project: AndroidProject) => void;
  onUpdateProject: (project: AndroidProject) => void;
  onOpenBuildCenter: () => void;
  onExportAndroidZip: (project: AndroidProject) => void;
  onAuthLost?: () => void;
  onConnectGithub?: () => void;
  onNotify: (msg: string) => void;
}

const SUPPORTED_TEXT_EXT = new Set([
  'txt', 'md', 'json', 'xml', 'kt', 'java', 'gradle', 'kts', 'properties', 'log', 'cfg',
]);
const SUPPORTED_IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

function inferExtFromLang(lang: string): string {
  const map: Record<string, string> = {
    kotlin: 'kt', kt: 'kt', java: 'java', xml: 'xml', json: 'json',
    gradle: 'kts', markdown: 'md', md: 'md', log: 'log',
  };
  return map[lang.toLowerCase()] || 'txt';
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Resize oversized phone screenshots safely so error text / GUI details stay crisp
 * while keeping the base64 payload comfortably under server size limits.
 */
async function prepareScreenshotForAi(
  file: File
): Promise<{ mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; dataBase64: string } | null> {
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed reading image'));
      reader.readAsDataURL(file);
    });

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed decoding image'));
      el.src = dataUrl;
    });

    const maxSide = 1440;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);

    const rawMime = (file.type || '').toLowerCase();
    const keepPng = rawMime === 'image/png' && file.size <= 900 * 1024 && scale === 1;
    const targetMime: 'image/png' | 'image/jpeg' | 'image/webp' = keepPng
      ? 'image/png'
      : rawMime === 'image/webp'
        ? 'image/webp'
        : 'image/jpeg';

    const outUrl = targetMime === 'image/png'
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL(targetMime, 0.84);
    const commaIdx = outUrl.indexOf(',');
    const dataBase64 = commaIdx >= 0 ? outUrl.slice(commaIdx + 1) : '';
    if (!dataBase64) return null;

    return { mimeType: targetMime, dataBase64 };
  } catch {
    return null;
  }
}

function normalizePatchPath(rawPath: string): string | null {
  const cleaned = (rawPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^generated-apps\/[^/]+\//i, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || /^[a-zA-Z]:/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/** Pick relevant generated source files so screenshot/log fixes can produce exact Kotlin/XML/Gradle patches. */
function selectRelevantSourceFiles(
  project: AndroidProject | null,
  promptAndLog: string
): Array<{ path: string; content: string }> {
  if (!project) return [];
  const all = generateProjectFiles(project);
  const lower = promptAndLog.toLowerCase();
  const parsed = parseDiagnosticLog(promptAndLog);
  const diagPath = parsed.filePath ? normalizePatchPath(parsed.filePath)?.toLowerCase() || '' : '';
  const diagBase = diagPath ? diagPath.split('/').pop() || '' : '';

  const scored = all
    .map((f) => {
      const pLower = f.path.toLowerCase().replace(/^generated-apps\/[^/]+\//i, '').replace(/^\/+/, '');
      const base = pLower.split('/').pop() || pLower;
      let score = 0;
      if (diagPath && (pLower === diagPath || pLower.endsWith('/' + diagPath) || diagPath.endsWith('/' + pLower))) {
        score += 500;
      } else if (diagBase && base === diagBase) {
        score += 200;
      }
      if (base && lower.includes(base)) score += 100;
      if (base.replace(/\.(kt|java|xml|kts)$/, '') && lower.includes(base.replace(/\.(kt|java|xml|kts)$/, ''))) {
        score += 40;
      }
      if (pLower.endsWith('androidmanifest.xml')) score += 20;
      if (pLower.endsWith('app/build.gradle.kts')) score += 18;
      if (pLower.endsWith('build.gradle.kts') || pLower.endsWith('settings.gradle.kts')) score += 14;
      if (pLower.includes('mainactivity.')) score += 15;
      if (pLower.includes('/layout/activity_')) score += 10;
      if (project.fileOverrides && project.fileOverrides[f.path]) score += 25;
      if (pLower.endsWith('activity.kt') || pLower.endsWith('activity.java')) score += 8;
      return { file: f, score };
    })
    .filter((entry) => entry.score > 0 && entry.file.content.length <= 28000)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  return scored.map((entry) => ({
    path: entry.file.path,
    content: entry.file.content,
  }));
}

function mapSpecToProject(
  spec: AgentApiPayload['spec'],
  language: CodeLanguage,
  existing: AndroidProject | null,
  isUpdate: boolean,
  filePatches?: Array<{ path: string; reason: string; content: string }>
): AndroidProject {
  const baseProject: AndroidProject =
    isUpdate && existing
      ? existing
      : {
          id: `proj-${Date.now()}`,
          name: spec.name,
          packageName: spec.packageName,
          summary: spec.summary,
          description: spec.summary,
          language,
          minSdk: spec.minSdk || 24,
          targetSdk: spec.targetSdk || 35,
          primaryColor: spec.primaryColor || '#0D9488',
          planApproved: true,
          features: [],
          architectureNotes: [],
          plugins: [],
          screens: [],
          tables: [],
          workflows: [],
          fileOverrides: {},
          snapshots: [],
          revisions: [],
          updatedAt: new Date().toISOString(),
          buildConfig: {
            variant: 'debug',
            offlineCache: true,
            ramProfile: 'balanced',
            minifyEnabled: false,
            versionCode: 1,
            versionName: '1.0.0',
            ndkEnabled: false,
            keystoreAlias: 'nice-release-key',
          },
        };

  const nextOverrides: Record<string, string> = { ...(baseProject.fileOverrides || {}) };
  if (Array.isArray(filePatches)) {
    for (const patch of filePatches) {
      if (patch?.path && typeof patch.content === 'string') {
        const normalized = normalizePatchPath(patch.path);
        if (normalized) {
          nextOverrides[normalized] = patch.content;
        }
      }
    }
  }

  return {
    ...baseProject,
    name: spec.name || baseProject.name,
    packageName: spec.packageName || baseProject.packageName,
    summary: spec.summary || baseProject.summary,
    description: spec.summary || baseProject.description,
    language: isUpdate && existing ? existing.language : language,
    minSdk: spec.minSdk || baseProject.minSdk || 24,
    targetSdk: spec.targetSdk || baseProject.targetSdk || 35,
    primaryColor: spec.primaryColor || baseProject.primaryColor || '#0D9488',
    secondaryColor: spec.secondaryColor ?? baseProject.secondaryColor,
    navigationType: spec.navigationType ?? baseProject.navigationType,
    domainCategory: spec.domainCategory ?? baseProject.domainCategory,
    storageStrategy: spec.storageStrategy ?? baseProject.storageStrategy,
    deviceCompatibility: spec.deviceCompatibility ?? baseProject.deviceCompatibility,
    permissionNotes: spec.permissionNotes ?? baseProject.permissionNotes,
    dependenciesRationale: spec.dependenciesRationale ?? baseProject.dependenciesRationale,
    knownLimitations: spec.knownLimitations ?? baseProject.knownLimitations,
    toolsIncluded: spec.toolsIncluded ?? baseProject.toolsIncluded,
    sampleItems: spec.sampleItems ?? baseProject.sampleItems,
    planApproved: true,
    features: spec.features || baseProject.features || [],
    architectureNotes: spec.architectureNotes || baseProject.architectureNotes || [],
    plugins: spec.plugins || baseProject.plugins || [],
    screens:
      Array.isArray(spec.screens) && spec.screens.length > 0
        ? spec.screens.map((s, si) => ({
            id: `scr-${Date.now()}-${si}`,
            name: s.name,
            layoutName: s.layoutName,
            description: s.description,
            components: (s.components || []).map((c, ci) => ({
              id: `cmp-${Date.now()}-${si}-${ci}`,
              type: c.type,
              viewId: c.viewId,
              label: c.label,
              hint: c.hint,
              widthMode: c.widthMode || 'match_parent',
              actionType: c.actionType,
              actionTarget: c.actionTarget,
            })),
          }))
        : baseProject.screens,
    tables:
      Array.isArray(spec.tables)
        ? spec.tables.map((t, ti) => ({
            id: `tbl-${Date.now()}-${ti}`,
            name: t.name,
            tableName: t.tableName,
            columns: (t.columns || []).map((col, ci) => ({
              id: `col-${Date.now()}-${ti}-${ci}`,
              ...col,
            })),
          }))
        : baseProject.tables,
    workflows:
      Array.isArray(spec.workflows)
        ? spec.workflows.map((w, wi) => ({
            id: `wf-${Date.now()}-${wi}`,
            ...w,
          }))
        : baseProject.workflows,
    fileOverrides: nextOverrides,
    updatedAt: new Date().toISOString(),
  };
}

export const ChatWorkspaceView: React.FC<ChatWorkspaceViewProps> = ({
  conversation,
  activeProject,
  defaultAiMode,
  sendOnEnter,
  pendingFixLog,
  onClearPendingFixLog,
  onChangeMode,
  onUpdateConversation,
  onCreateProjectFromAgent,
  onUpdateProject,
  onOpenBuildCenter,
  onExportAndroidZip,
  onAuthLost,
  onConnectGithub,
  onNotify,
}) => {
  const [input, setInput] = useState('');
  const [aiMode, setAiMode] = useState<ChatAiMode>(defaultAiMode);
  const [primaryChoice, setPrimaryChoice] = useState<'create' | 'update' | null>(() => {
    if (activeProject) return defaultAiMode === 'apk-create' ? 'create' : 'update';
    if (defaultAiMode === 'apk-create') return 'create';
    if (defaultAiMode === 'apk-update' || defaultAiMode === 'apk-fix') return 'update';
    return null;
  });
  const [showBuildPanel, setShowBuildPanel] = useState(false);
  const [showFilesPanel, setShowFilesPanel] = useState(false);
  const [language, setLanguage] = useState<CodeLanguage>('kotlin');
  const [sending, setSending] = useState(false);
  const [streamingLabel, setStreamingLabel] = useState('Working on APK…');
  const [attachments, setAttachments] = useState<ChatAttachmentMeta[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [composerBottomInset, setComposerBottomInset] = useState(0);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [viewerFile, setViewerFile] = useState<FileOpenEntry | null>(null);
  const [tempSessionId] = useState<string>(() => createTempSessionId('apkfix'));
  const tempItemsRef = useRef<TempAttachmentItem[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const generationIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const modeRef = useRef<HTMLDivElement | null>(null);

  const workflow = useCloudBuildWorkflow({
    project: activeProject,
    activeRepo: activeProject?.githubRepo || null,
    onUpdateProject,
    onAuthLost,
    onNotify,
  });

  const projectFilesList = useMemo(
    () => (activeProject ? generateProjectFiles(activeProject) : []),
    [activeProject]
  );

  useEffect(() => {
    setAiMode(defaultAiMode);
    if (defaultAiMode === 'apk-create') setPrimaryChoice('create');
    else if (defaultAiMode === 'apk-update' || defaultAiMode === 'apk-fix') setPrimaryChoice('update');
  }, [defaultAiMode]);

  useEffect(() => {
    if (activeProject && primaryChoice === null) {
      setPrimaryChoice('update');
    }
  }, [activeProject, primaryChoice]);

  useEffect(() => {
    if (pendingFixLog === null || pendingFixLog === undefined) return;
    setPrimaryChoice('update');
    setAiMode('apk-fix');
    onChangeMode('apk-fix');
    if (pendingFixLog.trim()) {
      setInput(`Fix this APK build error:\n\n${extractErrorDigest(pendingFixLog.trim(), 8000)}`);
    } else {
      setInput('Analyze the attached APK screenshot and fix all visible errors, GUI defects, tool issues, or logic bugs.');
    }
    onClearPendingFixLog?.();
    setTimeout(() => textareaRef.current?.focus(), 60);
  }, [pendingFixLog, onChangeMode, onClearPendingFixLog]);

  const checkBackend = useCallback(async () => {
    const res = await getApiJson<{ connected: boolean }>('/api/auth/status');
    setBackendOnline(res.ok);
  }, []);

  useEffect(() => {
    void checkBackend();
  }, [checkBackend]);

  // Keep always-open composer above Android soft keyboard
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const onResize = () => {
      const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setComposerBottomInset(offset > 40 ? offset : 0);
    };
    vv.addEventListener('resize', onResize);
    vv.addEventListener('scroll', onResize);
    return () => {
      vv.removeEventListener('resize', onResize);
      vv.removeEventListener('scroll', onResize);
    };
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (modeRef.current && !modeRef.current.contains(e.target as Node)) setShowModeMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowModeMenu(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  // Auto-cleanup temporary screenshot session on unmount / tab close
  useEffect(() => {
    const onUnload = () => {
      if (tempItemsRef.current.length > 0) {
        markTempSessionForCleanupBeacon(tempSessionId);
      }
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      if (tempItemsRef.current.length > 0) {
        const hadServer = tempItemsRef.current.some((a) => a.storedServer);
        const hadNative = tempItemsRef.current.some((a) => a.storedNative);
        void clearTempSessionAndVerify(tempSessionId, { hadServerFiles: hadServer, hadNativeFiles: hadNative });
      }
    };
  }, [tempSessionId]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(60, Math.min(el.scrollHeight, 160))}px`;
  }, [input]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [conversation.messages.length, sending]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    setShowScrollBtn(el.scrollHeight - el.scrollTop - el.clientHeight > 180);
  };

  const handleAttachFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || fileList.length === 0) return;
    setAttachError(null);
    const filesArr = Array.from(fileList);
    const added: ChatAttachmentMeta[] = [];

    for (const file of filesArr) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const isImageByMime = file.type.startsWith('image/');
      if (SUPPORTED_IMAGE_EXT.has(ext) || isImageByMime) {
        if (attachments.filter((a) => a.kind === 'image').length + added.filter((a) => a.kind === 'image').length >= 4) {
          setAttachError('You can attach up to 4 screenshots at once.');
          break;
        }
        const prepared = await prepareScreenshotForAi(file);
        if (!prepared) {
          setAttachError(`Could not process screenshot "${file.name}". Use PNG, JPEG, or WebP.`);
          continue;
        }
        const tempRes = await attachFileToTempSession(tempSessionId, file).catch(() => null);
        if (tempRes?.ok) tempItemsRef.current.push(tempRes.item);
        const previewUrl =
          tempRes?.ok && tempRes.item.previewUrl
            ? tempRes.item.previewUrl
            : URL.createObjectURL(file);

        added.push({
          id: tempRes?.ok ? tempRes.item.id : `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name || `screenshot-${Date.now()}.png`,
          size: file.size,
          kind: 'image',
          previewUrl,
          mimeType: prepared.mimeType,
          base64: prepared.dataBase64,
        });
      } else if (SUPPORTED_TEXT_EXT.has(ext)) {
        if (file.size > 1024 * 1024) {
          setAttachError(`"${file.name}" exceeds the 1 MB log/text file limit.`);
          continue;
        }
        try {
          const text = await file.text();
          added.push({
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            size: file.size,
            kind: ext === 'log' || ext === 'txt' || ext === 'md' ? 'document' : 'code',
            textPreview: text.slice(0, 12000),
          });
        } catch {
          setAttachError(`Could not read "${file.name}" as UTF-8 text.`);
        }
      } else {
        setAttachError(
          `Unsupported file "${file.name}". Attach APK screenshots (PNG/JPG/WebP) or error logs/source files (.log, .txt, .xml, .kt, .java, .kts).`
        );
      }
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
      // Automatically switch to Fix from Screenshot mode if user attaches a screenshot in Create mode without typing
      if (added.some((a) => a.kind === 'image') && aiMode === 'apk-create' && !input.trim() && activeProject) {
        setAiMode('apk-fix');
        onChangeMode('apk-fix');
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleAttachFiles(imageFiles);
      onNotify(`Attached ${imageFiles.length} screenshot(s) from clipboard.`);
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.previewUrl) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {
          // Ignore
        }
      }
      return prev.filter((a) => a.id !== id);
    });
  };

  const stopGeneration = () => {
    generationIdRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setStreamingLabel('Working on APK…');
    onNotify('APK Agent stopped.');
  };

  const appendAssistantMessage = (
    baseMessages: ChatMessage[],
    msg: Omit<ChatMessage, 'id' | 'role' | 'timestamp'>
  ) => {
    const assistantMsg: ChatMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'assistant',
      timestamp: new Date().toISOString(),
      ...msg,
    };
    onUpdateConversation({
      ...conversation,
      title:
        conversation.messages.length === 0 && baseMessages[0]?.content
          ? baseMessages[0].content.trim().slice(0, 48)
          : conversation.title,
      messages: [...baseMessages, assistantMsg],
      updatedAt: new Date().toISOString(),
    });
  };

  const executePrompt = async (
    rawText: string,
    msgAttachments: ChatAttachmentMeta[],
    baseMessagesOverride?: ChatMessage[]
  ) => {
    const trimmed = rawText.trim();
    const imageAtts = msgAttachments.filter((a) => a.kind === 'image' && a.base64 && a.mimeType);
    if (!trimmed && msgAttachments.length === 0) return;
    if (sending) return;

    const myGenId = ++generationIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;

    const effectiveLabel =
      trimmed ||
      (imageAtts.length > 0
        ? `Analyze ${imageAtts.length} screenshot(s) and fix APK issues`
        : 'Analyze attached log/file');

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: effectiveLabel,
      timestamp: new Date().toISOString(),
      mode: aiMode,
      projectId: activeProject?.id || null,
      attachments: msgAttachments.length > 0 ? msgAttachments : undefined,
    };

    const nextMessages = [...(baseMessagesOverride ?? conversation.messages), userMsg];
    const nextTitle =
      (baseMessagesOverride ?? conversation.messages).length === 0
        ? effectiveLabel.slice(0, 48)
        : conversation.title;

    onUpdateConversation({
      ...conversation,
      title: nextTitle,
      projectId: conversation.projectId || activeProject?.id || null,
      messages: nextMessages,
      updatedAt: new Date().toISOString(),
    });

    setInput('');
    setAttachments([]);
    setAttachError(null);
    setSending(true);
    const baseStreamingLabel =
      imageAtts.length > 0
        ? `Inspecting ${imageAtts.length} screenshot(s) & generating APK fix…`
        : aiMode === 'apk-fix'
          ? 'Diagnosing APK issue & preparing fix…'
          : aiMode === 'apk-update'
            ? 'Updating active APK project…'
            : aiMode === 'offline'
              ? 'Running offline APK generator…'
              : 'Creating Android APK project…';
    setStreamingLabel(baseStreamingLabel);

    const startedAtMs = Date.now();
    let timedOut = false;
    const progressTimer =
      aiMode === 'offline'
        ? null
        : window.setInterval(() => {
            const elapsedSec = Math.floor((Date.now() - startedAtMs) / 1000);
            if (elapsedSec >= 30 && imageAtts.length === 0) {
              setStreamingLabel(`${baseStreamingLabel} (${elapsedSec}s — will auto-fallback if slow)`);
            } else {
              setStreamingLabel(`${baseStreamingLabel} (${elapsedSec}s)`);
            }
          }, 1000);
    const requestTimeoutMs = imageAtts.length > 0 ? 75000 : 55000;
    const timeoutId =
      aiMode === 'offline'
        ? null
        : window.setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, requestTimeoutMs);

    const attachedTextContext = msgAttachments
      .filter((a) => a.textPreview)
      .map((a) => `\n--- Attached file: ${a.name} ---\n${a.textPreview}\n`)
      .join('');

    const runLocalFallback = (reason: string) => {
      const isUpdate = Boolean(
        (aiMode === 'apk-update' || (aiMode !== 'apk-create' && activeProject)) &&
          activeProject &&
          /\b(update|modify|change|add|fix|edit)\b/i.test(trimmed)
      );
      const payload = buildLocalAgentResponse(
        `${trimmed}${attachedTextContext}`.trim(),
        isUpdate ? 'modify' : 'create',
        language,
        activeProject
      );
      const mapped = mapSpecToProject(payload.spec, language, activeProject, isUpdate);
      if (isUpdate) onUpdateProject(mapped);
      else onCreateProjectFromAgent(mapped);
      appendAssistantMessage(nextMessages, {
        content: [
          `_${reason}_`,
          '',
          `**${payload.actionTaken}**`,
          `APK: **${mapped.name}** (\`${mapped.packageName}\`) · ${mapped.screens.length} screen(s)`,
          '',
          ...(payload.agentSteps || []).slice(0, 6).map((s) => `- ${s}`),
        ].join('\n'),
        mode: aiMode,
        modelLabel: 'Built-in APK Engine (Fallback)',
        source: 'local',
        projectId: mapped.id,
        projectAction: isUpdate ? 'updated' : 'created',
      });
      onNotify(
        isUpdate
          ? `Updated ${mapped.name} via Built-in Engine`
          : `Created ${mapped.name} via Built-in Engine`
      );
    };

    try {
      // Offline mode — zero cloud calls, honestly refuses screenshot vision
      if (aiMode === 'offline') {
        if (imageAtts.length > 0) {
          appendAssistantMessage(nextMessages, {
            content:
              'Screenshot dekh kar error/GUI/logic fix karne ke liye **Fix from Screenshot** mode use karein (Offline Engine image inspect nahi kar sakta).',
            mode: 'offline',
            modelLabel: 'Offline APK Engine',
            source: 'local',
            error: true,
          });
          return;
        }
        const isUpdate = Boolean(
          activeProject && /\b(update|modify|change|add|fix|edit)\b/i.test(trimmed)
        );
        const payload = buildLocalAgentResponse(
          `${trimmed}${attachedTextContext}`.trim(),
          isUpdate ? 'modify' : 'create',
          language,
          activeProject
        );
        if (myGenId !== generationIdRef.current) return;
        const mapped = mapSpecToProject(payload.spec, language, activeProject, isUpdate);
        if (isUpdate) onUpdateProject(mapped);
        else onCreateProjectFromAgent(mapped);
        appendAssistantMessage(nextMessages, {
          content: [
            `**${payload.actionTaken}**`,
            '',
            `APK: **${mapped.name}** (\`${mapped.packageName}\`) · ${mapped.screens.length} screen(s)`,
            '',
            ...(payload.agentSteps || []).slice(0, 6).map((s) => `- ${s}`),
          ].join('\n'),
          mode: 'offline',
          modelLabel: 'Offline APK Engine',
          source: 'local',
          projectId: mapped.id,
          projectAction: isUpdate ? 'updated' : 'created',
        });
        onNotify(isUpdate ? `Updated ${mapped.name} (offline)` : `Created ${mapped.name} (offline)`);
        return;
      }

      // Online multimodal APK Agent (Create / Update / Fix from Screenshot)
      const apiMode: 'create' | 'modify' | 'fix' =
        aiMode === 'apk-fix'
          ? 'fix'
          : aiMode === 'apk-update' && activeProject
            ? 'modify'
            : 'create';

      const projectFiles =
        apiMode === 'fix' || apiMode === 'modify'
          ? selectRelevantSourceFiles(activeProject, `${trimmed}\n${attachedTextContext}`)
          : [];

      const requestId = `apk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      const applyCloudPayload = (parsed: AgentApiPayload) => {
        const isUpdateOrFix = Boolean((apiMode === 'modify' || apiMode === 'fix') && activeProject);
        const patches = Array.isArray(parsed.filePatches) ? parsed.filePatches : [];
        const mapped = mapSpecToProject(
          parsed.spec,
          language,
          activeProject,
          isUpdateOrFix,
          patches
        );

        if (isUpdateOrFix) onUpdateProject(mapped);
        else onCreateProjectFromAgent(mapped);

        const md = [
          `**${parsed.actionTaken || (isUpdateOrFix ? 'APK updated' : 'New APK created')}**`,
          `APK: **${mapped.name}** (\`${mapped.packageName}\`) · ${mapped.screens.length} screen(s)${
            patches.length > 0 ? ` · ${patches.length} source patch(es) applied` : ''
          }`,
          '',
          ...(parsed.agentSteps || []).slice(0, 8).map((s) => `- ${s}`),
        ].join('\n');

        appendAssistantMessage(nextMessages, {
          content: md,
          mode: aiMode,
          modelLabel: imageAtts.length > 0 ? 'Gemini Vision APK Agent' : 'Gemini APK Agent',
          source: 'cloud',
          projectId: mapped.id,
          projectAction: apiMode === 'fix' ? 'fixed' : isUpdateOrFix ? 'updated' : 'created',
          diagnosis: parsed.diagnosis || undefined,
          screenshotsAnalyzed: parsed.screenshotsAnalyzed || imageAtts.length,
          appliedPatches: patches.map((p) => ({ path: p.path, reason: p.reason })),
          codeFiles:
            patches.length > 0
              ? patches.map((p) => ({
                  path: p.path,
                  language: inferExtFromLang(p.path.split('.').pop() || 'txt'),
                  content: p.content,
                }))
              : undefined,
        });

        onNotify(
          apiMode === 'fix'
            ? `Fixed ${mapped.name}${patches.length > 0 ? ` (${patches.length} patch)` : ''}`
            : isUpdateOrFix
              ? `Updated ${mapped.name}`
              : `Created new APK: ${mapped.name}`
        );
      };

      const recoverBackgroundJob = async (): Promise<(AgentApiPayload & { error?: string }) | null> => {
        setStreamingLabel('Connection paused in background — recovering APK result…');
        await waitForForeground(25000);
        const deadline = Date.now() + 45000;
        while (Date.now() < deadline && myGenId === generationIdRef.current && !controller.signal.aborted) {
          try {
            const jobResp = await fetch(getApiUrl(`/api/ai/agent/job/${encodeURIComponent(requestId)}`), {
              credentials: 'include',
              signal: controller.signal,
            });
            if (jobResp.status === 404) return null;
            const jobData = (await jobResp.json().catch(() => null)) as
              | { status?: 'running' | 'done' | 'error'; result?: AgentApiPayload; error?: string }
              | null;
            if (jobData?.status === 'done' && jobData.result?.spec) {
              return jobData.result;
            }
            if (jobData?.status === 'error') {
              return { error: jobData.error || 'APK Agent job failed.' } as AgentApiPayload & { error?: string };
            }
          } catch {
            if (controller.signal.aborted || myGenId !== generationIdRef.current) return null;
            await waitForForeground(10000);
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        return null;
      };

      let parsed: (AgentApiPayload & { error?: string; requestId?: string; status?: string }) | null = null;
      let httpStatus = 200;
      let hadBackgroundDrop = false;

      try {
        const response = await fetch(getApiUrl('/api/ai/agent'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            requestId,
            command: trimmed,
            mode: apiMode,
            language,
            activeProject: apiMode === 'create' ? null : activeProject,
            errorLog: attachedTextContext || (apiMode === 'fix' ? trimmed : ''),
            projectFiles,
            screenshots: imageAtts.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              dataBase64: a.base64,
            })),
          }),
        });
        if (myGenId !== generationIdRef.current) return;
        httpStatus = response.status;
        const raw = await response.text();
        try {
          parsed = raw ? JSON.parse(raw) : null;
        } catch {
          parsed = null;
        }
        // HTTP 202 is the expected acknowledgement for the server-side background AI job.
        // Keep this request in Cloud mode and poll until the real Agent payload is ready.
        if (response.status === 202 && parsed && typeof parsed.requestId === 'string') {
          const acceptedJobId = parsed.requestId;
          const jobDeadline = Date.now() + 570000;
          setStreamingLabel('Cloud AI is working — waiting for the generated APK project…');
          let jobFinished = false;

          while (
            Date.now() < jobDeadline &&
            myGenId === generationIdRef.current &&
            !controller.signal.aborted
          ) {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            if (myGenId !== generationIdRef.current || controller.signal.aborted) return;

            try {
              const jobResponse = await fetch(
                getApiUrl(`/api/ai/agent/job/${encodeURIComponent(acceptedJobId)}`),
                { credentials: 'include', signal: controller.signal }
              );
              const jobData = (await jobResponse.json().catch(() => null)) as
                | { status?: 'running' | 'done' | 'error' | 'not_found'; result?: AgentApiPayload; error?: string }
                | null;

              if (jobData?.status === 'done' && jobData.result?.spec) {
                parsed = jobData.result;
                jobFinished = true;
                break;
              }
              if (jobData?.status === 'error' || jobData?.status === 'not_found') {
                parsed = { error: jobData.error || 'Cloud AI background job failed or expired.' } as AgentApiPayload & { error?: string };
                jobFinished = true;
                break;
              }
              if (!jobResponse.ok && jobData?.status !== 'running') {
                parsed = { error: jobData?.error || `Background job status failed (HTTP ${jobResponse.status}).` } as AgentApiPayload & { error?: string };
                jobFinished = true;
                break;
              }
            } catch (pollError) {
              if (controller.signal.aborted || myGenId !== generationIdRef.current) return;
              if (!isTransientFetchError(pollError)) {
                parsed = { error: pollError instanceof Error ? pollError.message : 'Could not check Cloud AI job status.' } as AgentApiPayload & { error?: string };
                jobFinished = true;
                break;
              }
            }
          }

          if (!jobFinished && !parsed?.spec) {
            parsed = { error: 'Cloud AI is still processing after 9.5 minutes. Keep the app open and retry if the result does not arrive.' } as AgentApiPayload & { error?: string };
          }
        }

        if (!response.ok && response.status !== 202 || !parsed || !parsed.spec) {
          const errText = parsed?.error || `Server returned HTTP ${httpStatus}.`;
          const canFallback = imageAtts.length === 0 && httpStatus >= 500;
          if (canFallback) {
            runLocalFallback(
              `Cloud AI unavailable (${errText}) — switched to Built-in APK Engine so your project is ready right away.`
            );
            return;
          }
          appendAssistantMessage(nextMessages, {
            content: `**APK Agent error:** ${errText}`,
            mode: aiMode,
            modelLabel: 'Gemini APK Agent',
            source: 'cloud',
            error: true,
          });
          return;
        }
      } catch (fetchErr) {
        if (myGenId !== generationIdRef.current) return;
        if (!isTransientFetchError(fetchErr) || timedOut) {
          throw fetchErr;
        }
        // Android likely dropped the socket while app was backgrounded; try recovering the completed server job.
        hadBackgroundDrop = true;
        const recovered = await recoverBackgroundJob();
        if (myGenId !== generationIdRef.current) return;
        if (recovered && recovered.spec) {
          parsed = recovered;
        } else {
          const errMsg =
            recovered?.error || 'Connection paused while app was in background.';
          if (imageAtts.length === 0) {
            runLocalFallback(`${errMsg} Generated right away using Built-in APK Engine.`);
            return;
          }
          appendAssistantMessage(nextMessages, {
            content: `**Connection interrupted in background:** ${errMsg} Please keep the app open for a few seconds and tap Regenerate.`,
            mode: aiMode,
            modelLabel: 'Gemini Vision APK Agent',
            source: 'cloud',
            error: true,
          });
          return;
        }
      }

      if (hadBackgroundDrop && !parsed?.spec) return;
      applyCloudPayload(parsed!);
    } catch (err) {
      if (myGenId !== generationIdRef.current) return;
      if (timedOut) {
        if (imageAtts.length === 0) {
          runLocalFallback(
            'Cloud AI timed out after 55s — generated immediately using Built-in APK Engine.'
          );
          return;
        }
        appendAssistantMessage(nextMessages, {
          content:
            '**APK Agent timeout:** Cloud AI did not respond within 75s while inspecting screenshots. Please check backend connection and try again.',
          mode: aiMode,
          modelLabel: 'Gemini Vision APK Agent',
          source: 'cloud',
          error: true,
        });
        return;
      }
      if ((err as Error)?.name === 'AbortError') {
        appendAssistantMessage(nextMessages, {
          content: '_Stopped by user._',
          mode: aiMode,
          stopped: true,
        });
        return;
      }
      const friendlyError = isTransientFetchError(err)
        ? 'Network dropped while app was in background or offline.'
        : err instanceof Error
          ? err.message
          : 'Request failed.';
      if (imageAtts.length === 0) {
        runLocalFallback(`${friendlyError} Generated using Built-in APK Engine.`);
        return;
      }
      appendAssistantMessage(nextMessages, {
        content: `**Error:** ${friendlyError}`,
        mode: aiMode,
        error: true,
      });
    } finally {
      if (progressTimer !== null) window.clearInterval(progressTimer);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (myGenId === generationIdRef.current) {
        abortRef.current = null;
        setSending(false);
        setStreamingLabel('Working on APK…');
      }
    }
  };

  const handleRegenerate = (assistantIdx: number) => {
    const priorMessages = conversation.messages.slice(0, assistantIdx);
    const lastUser = [...priorMessages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    const beforeUser = priorMessages.slice(0, priorMessages.lastIndexOf(lastUser));
    void executePrompt(lastUser.content, lastUser.attachments || [], beforeUser);
  };

  const handleEditResend = (msgId: string) => {
    const idx = conversation.messages.findIndex((m) => m.id === msgId);
    if (idx < 0 || !editingText.trim()) return;
    const before = conversation.messages.slice(0, idx);
    setEditingMsgId(null);
    void executePrompt(editingText, conversation.messages[idx].attachments || [], before);
  };

  const activeModeObj = AI_MODE_OPTIONS.find((m) => m.id === aiMode) || AI_MODE_OPTIONS[0];
  const hasImageAttached = attachments.some((a) => a.kind === 'image');

  const handleSelectPrimaryOption = (choice: 'create' | 'update') => {
    setPrimaryChoice(choice);
    const nextMode: ChatAiMode = choice === 'create' ? 'apk-create' : 'apk-update';
    setAiMode(nextMode);
    onChangeMode(nextMode);
    textareaRef.current?.focus();
  };

  const handleToolbarPushFile = async () => {
    setShowBuildPanel(true);
    if (!activeProject) {
      onNotify('Create or select an APK project first before pushing files.');
      textareaRef.current?.focus();
      return;
    }
    if (workflow.configured === false && onConnectGithub) {
      onConnectGithub();
      return;
    }
    await workflow.handleStartBuild();
  };

  const handleToolbarBuildStatus = async () => {
    setShowBuildPanel(true);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    await workflow.loadStatus();
  };

  const handleToolbarBuildResult = async () => {
    setShowBuildPanel(true);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    if (workflow.latest) {
      await workflow.fetchRunLog(workflow.latest);
    } else {
      await workflow.loadStatus();
    }
  };

  const handleToolbarFixErrors = async () => {
    setPrimaryChoice('update');
    setAiMode('apk-fix');
    onChangeMode('apk-fix');
    setShowBuildPanel(true);
    if (workflow.latest) {
      const digest = await workflow.fetchErrorDigestForFix();
      if (digest) {
        setInput(`Fix this APK build error:\n\n${digest}`);
      }
    } else {
      setInput('Analyze the error log or attached screenshot and fix all APK issues.');
    }
    setTimeout(() => textareaRef.current?.focus(), 50);
  };

  const handleToolbarFixAndRebuild = async () => {
    setShowBuildPanel(true);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    if (!activeProject) {
      onNotify('Create or select an APK project first.');
      return;
    }
    if (workflow.configured === false && onConnectGithub) {
      onConnectGithub();
      return;
    }
    await workflow.handleAutoFixAndRebuild();
  };

  const outcomeButtonLabel = (() => {
    switch (workflow.outcome) {
      case 'uploading':
        return 'Uploading…';
      case 'building':
        return 'Building…';
      case 'success':
        return 'Build Success';
      case 'failed':
        return 'Build Failed';
      case 'cancelled':
        return 'Build Cancelled';
      case 'error':
        return 'Build Error';
      case 'disconnected':
        return 'Not Connected';
      default:
        return 'Ready';
    }
  })();

  const outcomeButtonClass = (() => {
    switch (workflow.outcome) {
      case 'success':
        return 'border-emerald-500/45 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300';
      case 'failed':
      case 'error':
        return 'border-red-500/45 bg-red-500/12 text-red-700 dark:text-red-300';
      case 'uploading':
      case 'building':
        return 'border-amber-500/45 bg-amber-500/12 text-amber-800 dark:text-amber-300';
      default:
        return 'border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db]';
    }
  })();

  const SendIcon = ACTION_ICONS.send;
  const StopIcon = ACTION_ICONS.stop;
  const AttachIcon = ACTION_ICONS.attach;
  const ImageIcon = ACTION_ICONS.image;
  const CopyIcon = ACTION_ICONS.copy;
  const RegenIcon = ACTION_ICONS.regenerate;
  const EditIcon = ACTION_ICONS.edit;
  const ScrollDownIcon = ACTION_ICONS.scrollDown;
  const ChevronDownIcon = ACTION_ICONS.chevronDown;
  const LoadingIcon = ACTION_ICONS.loading;
  const CloseIcon = ACTION_ICONS.close;
  const FileIcon = ACTION_ICONS.file;
  const BuildIcon = ACTION_ICONS.build;
  const DownloadIcon = ACTION_ICONS.download;
  const RepairIcon = ACTION_ICONS.repair;
  const SuccessIcon = ACTION_ICONS.success;
  const ErrorIcon = ACTION_ICONS.error;
  const PushIcon = ACTION_ICONS.github;
  const AndroidIcon = ACTION_ICONS.android;

  const hasBuildInfo =
    showBuildPanel ||
    workflow.startingBuild ||
    workflow.isAutoFixing ||
    Boolean(workflow.dispatched) ||
    Boolean(workflow.buildError) ||
    Boolean(workflow.statusError) ||
    Boolean(workflow.autoFixBanner) ||
    workflow.autoFixSteps.length > 0 ||
    Boolean(workflow.latestLog);

  return (
    <div
      className="flex flex-col flex-1 min-h-0 relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void handleAttachFiles(e.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-30 rounded-2xl border-2 border-dashed border-teal-500 bg-teal-500/10 flex items-center justify-center text-sm font-medium text-teal-700 dark:text-teal-300 text-center px-4">
          Drop APK screenshots (PNG/JPG/WebP) or build logs here
        </div>
      )}

      {/* TOP REGION (Fixed): Primary Create/Update options + ONE Fixed Workflow Toolbar */}
      <div className="shrink-0 z-10 border-b border-slate-200 dark:border-[#2a2f3b] bg-white/95 dark:bg-[#111318]/95 backdrop-blur px-2.5 sm:px-6 py-2 space-y-2">
        <div className="max-w-[960px] mx-auto space-y-2">
          {/* Row 1: Two Main Options */}
          <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="APK Workflow Mode">
            <button
              type="button"
              role="tab"
              aria-selected={primaryChoice === 'create'}
              onClick={() => handleSelectPrimaryOption('create')}
              className={`min-h-[42px] px-3 py-2 text-xs sm:text-[13px] font-semibold rounded-lg border transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 cursor-pointer ${
                primaryChoice === 'create'
                  ? 'border-teal-600 bg-teal-600 text-white'
                  : 'border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:border-teal-500/50'
              }`}
            >
              <AndroidIcon className={ICON_SIZES.xs} />
              <span className="truncate">Create New APK</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={primaryChoice === 'update'}
              onClick={() => handleSelectPrimaryOption('update')}
              className={`min-h-[42px] px-3 py-2 text-xs sm:text-[13px] font-semibold rounded-lg border transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 cursor-pointer ${
                primaryChoice === 'update'
                  ? 'border-teal-600 bg-teal-600 text-white'
                  : 'border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:border-teal-500/50'
              }`}
            >
              <EditIcon className={ICON_SIZES.xs} />
              <span className="truncate">Update Existing APK</span>
            </button>
          </div>

          {/* Row 2: ONE Fixed Workflow Toolbar (shown ONLY here after selecting Create or Update) */}
          {primaryChoice !== null && (
            <div
              role="toolbar"
              aria-label="APK Workflow Toolbar"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
            >
              <button
                type="button"
                onClick={() => void handleToolbarPushFile()}
                disabled={workflow.startingBuild || workflow.isAutoFixing}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-teal-600/60 bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                title="Upload project files to GitHub and trigger cloud APK build"
              >
                <PushIcon className={`${ICON_SIZES.xs} ${workflow.startingBuild ? 'animate-spin' : ''}`} />
                <span>{workflow.startingBuild ? 'Pushing…' : 'Push File'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleToolbarBuildStatus()}
                disabled={workflow.loading}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                title="Check live GitHub Actions build status and view details"
              >
                <RegenIcon className={`${ICON_SIZES.xs} ${workflow.loading ? 'animate-spin' : ''}`} />
                <span>Build Status</span>
              </button>

              <button
                type="button"
                onClick={() => void handleToolbarBuildResult()}
                disabled={workflow.loadingLogs}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${outcomeButtonClass}`}
                title="Live build result — tap to view build logs"
              >
                {workflow.outcome === 'success' ? (
                  <SuccessIcon className={ICON_SIZES.xs} />
                ) : workflow.outcome === 'failed' || workflow.outcome === 'error' ? (
                  <ErrorIcon className={ICON_SIZES.xs} />
                ) : (
                  <BuildIcon
                    className={`${ICON_SIZES.xs} ${
                      workflow.outcome === 'uploading' || workflow.outcome === 'building' ? 'animate-spin' : ''
                    }`}
                  />
                )}
                <span>{outcomeButtonLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleToolbarFixErrors()}
                disabled={workflow.isAutoFixing}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                title="Load failed build error digest into the instruction input below"
              >
                <RepairIcon className={ICON_SIZES.xs} />
                <span>Fix Errors</span>
              </button>

              {workflow.isAutoFixing ? (
                <button
                  type="button"
                  onClick={workflow.handleStopAutoFix}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-rose-500/60 bg-rose-500/15 text-rose-700 dark:text-rose-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <StopIcon className="w-3 h-3 fill-current" />
                  <span>Stop Fix</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleToolbarFixAndRebuild()}
                  disabled={workflow.startingBuild}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-500/60 bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                  title="Auto-fetch error log, apply AI patches with backup, push files, and rebuild APK"
                >
                  <RepairIcon className={ICON_SIZES.xs} />
                  <span>Fix and Rebuild</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* MIDDLE REGION (Scrollable): Project details, files, build logs, errors & conversation (NO workflow toolbar buttons) */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 pt-3 pb-4"
      >
        <div className="max-w-[960px] mx-auto space-y-4">
          {/* Quiet unboxed Project Details line */}
          {activeProject && (
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-2.5 border-b border-slate-200/80 dark:border-[#222631] text-xs">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                <span className="font-semibold text-slate-900 dark:text-[#eceef2] truncate">
                  {activeProject.name}
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] truncate">
                  {activeProject.packageName}
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="text-slate-500 dark:text-[#848d9e] tabular-nums">
                  {activeProject.screens.length} screens
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span className="text-slate-500 dark:text-[#848d9e] tabular-nums">
                  {projectFilesList.length} files
                </span>
                {workflow.repoForCalls && (
                  <>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] truncate">
                      {workflow.repoForCalls}
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowFilesPanel((v) => !v)}
                className="text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showFilesPanel ? 'Hide files' : 'View files'}
              </button>
            </div>
          )}

          {/* Read-only Project Files Explorer */}
          {activeProject && showFilesPanel && (
            <div className={`rounded-xl p-3 space-y-2 ${UI_TOKENS.surface}`}>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-[#eceef2]">
                  Project Files ({projectFilesList.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowFilesPanel(false)}
                  className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto divide-y divide-slate-200/60 dark:divide-[#252a36]">
                {projectFilesList.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() =>
                      setViewerFile({
                        path: f.path,
                        content: f.content,
                        source: 'project',
                        readOnly: true,
                      })
                    }
                    className="w-full py-1.5 px-1 text-left font-mono text-[11px] text-slate-700 dark:text-[#b4bac6] hover:text-teal-700 dark:hover:text-teal-300 flex items-center gap-2 truncate cursor-pointer"
                  >
                    <FileIcon className={`${ICON_SIZES.xs} shrink-0 text-slate-400`} />
                    <span className="truncate">{f.path}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Read-only Build Details, Errors, Auto-Fix Trace & Logs Panel (NO workflow buttons inside) */}
          {hasBuildInfo && (
            <div className={`rounded-xl p-3 sm:p-3.5 space-y-2.5 text-xs ${UI_TOKENS.surface}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-[#eceef2]">
                    Build Output &amp; Logs
                  </span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className={`font-medium ${workflow.statusTone}`}>{workflow.statusText}</span>
                  {(workflow.dispatched?.commitSha || workflow.latest?.commitSha) && (
                    <>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                        {(workflow.dispatched?.commitSha || workflow.latest?.commitSha || '').slice(0, 7)}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="text-[11px] text-slate-500 dark:text-[#848d9e] tabular-nums">
                    Repairs {workflow.repairAttempts.length}/3
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  {workflow.apkArtifact && (
                    <a
                      href={getApiUrl(`/api/cloud-build/artifact/${workflow.apkArtifact.id}${workflow.repoQs}`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-teal-700 dark:text-teal-400 underline"
                    >
                      Download APK
                    </a>
                  )}
                  {(workflow.latest?.htmlUrl || workflow.dispatched?.actionsUrl) && (
                    <a
                      href={workflow.latest?.htmlUrl || workflow.dispatched?.actionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-slate-500 hover:text-slate-900 dark:hover:text-white underline"
                    >
                      GitHub Actions
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowBuildPanel(false);
                      workflow.setLatestLog(null);
                    }}
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    aria-label="Hide build output"
                  >
                    Hide
                  </button>
                </div>
              </div>

              {workflow.dispatched && (
                <p className="text-[11.5px] text-teal-800 dark:text-teal-200 leading-relaxed">
                  Uploaded {workflow.dispatched.uploadedFilesCount ?? ''} files to{' '}
                  <span className="font-mono">{workflow.dispatched.repo}</span> ({workflow.dispatched.projectPath}). Auto-checking status every 8s.
                </p>
              )}

              {workflow.buildError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11.5px] text-red-700 dark:text-red-300">
                  <span className="font-semibold">Error:</span> {workflow.buildError}
                </div>
              )}

              {!workflow.buildError && workflow.statusError && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-800 dark:text-amber-200">
                  {workflow.statusError}
                </div>
              )}

              {workflow.autoFixBanner && (
                <div
                  className={`rounded-lg px-3 py-2 text-[11.5px] border ${
                    workflow.autoFixBanner.tone === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : workflow.autoFixBanner.tone === 'error'
                        ? 'border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300'
                        : 'border-teal-500/35 bg-teal-500/10 text-teal-800 dark:text-teal-200'
                  }`}
                >
                  {workflow.autoFixBanner.text}
                </div>
              )}

              {workflow.autoFixSteps.length > 0 && (
                <div className="rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-50/70 dark:bg-[#11141a] px-3 py-2 space-y-1 font-mono text-[10.5px]">
                  <div className="font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                    <span>Auto-Fix Trace</span>
                    {workflow.isAutoFixing && <span className="text-amber-600 dark:text-amber-400">Running…</span>}
                  </div>
                  {workflow.autoFixSteps.map((st, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <span
                        className={
                          st.tone === 'ok'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : st.tone === 'error'
                              ? 'text-rose-600 dark:text-rose-400'
                              : st.tone === 'warn'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-teal-600 dark:text-teal-400'
                        }
                      >
                        {st.tone === 'ok' ? '✓' : st.tone === 'error' ? '✕' : st.tone === 'warn' ? '!' : '•'}
                      </span>
                      <span className="text-slate-700 dark:text-slate-300 break-words">
                        {st.attempt > 0 ? `[#${st.attempt}] ` : ''}
                        <strong>{st.stage}:</strong> {st.detail}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {workflow.loadingLogs && (
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <LoadingIcon className={`${ICON_SIZES.xs} animate-spin`} />
                  <span>Loading build logs…</span>
                </div>
              )}

              {workflow.latestLog && (
                <div className="rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-slate-950 text-slate-200 overflow-hidden">
                  <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between gap-2 text-[10.5px] font-mono">
                    <span className="truncate">{workflow.latestLog.title}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setViewerFile({
                          path: workflow.latestLog!.title,
                          content: workflow.latestLog!.content,
                          source: 'project',
                          readOnly: true,
                        });
                      }}
                      className="text-teal-400 hover:underline shrink-0 cursor-pointer"
                    >
                      Open full log
                    </button>
                  </div>
                  <pre className="p-3 text-[10.5px] leading-relaxed font-mono max-h-56 overflow-auto whitespace-pre-wrap break-words">
                    {extractErrorDigest(workflow.latestLog.content, 5000)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {conversation.messages.length === 0 ? (
            <div className="py-6 sm:py-10 space-y-3 text-center max-w-xl mx-auto">
              <h2 className="text-lg sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-[#eceef2] text-balance">
                {primaryChoice === 'update' && activeProject
                  ? `Updating ${activeProject.name}`
                  : 'Create or Update your Android APK'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-[#848d9e] leading-relaxed">
                {primaryChoice === null
                  ? 'Select Create New APK or Update Existing APK at the top to open the workflow toolbar. Type your instructions in the box below and tap Send.'
                  : 'Use the fixed workflow toolbar at the top for Push File, Build Status, Build Result, Fix Errors, and Fix and Rebuild. Type your instructions below and tap Send.'}
              </p>
            </div>
          ) : (
            conversation.messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1.5`}
                >
                  {isUser ? (
                    <div className="max-w-[90%] sm:max-w-[80%] space-y-1.5">
                      {editingMsgId === msg.id ? (
                        <div className={`p-3 rounded-2xl space-y-2 ${UI_TOKENS.surface}`}>
                          <textarea
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            rows={3}
                            className={`w-full p-2.5 text-sm resize-none ${UI_TOKENS.input}`}
                            autoFocus
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingMsgId(null)}
                              className={UI_TOKENS.btnSecondary}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleEditResend(msg.id)}
                              className={UI_TOKENS.btnPrimary}
                            >
                              Save &amp; resend
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-2xl rounded-tr-sm px-4 py-2.5 text-[14.5px] leading-relaxed bg-slate-200 text-slate-900 dark:bg-[#252a36] dark:text-[#f1f5f9] whitespace-pre-wrap break-words">
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2 mb-2">
                              {msg.attachments.map((att) =>
                                att.previewUrl ? (
                                  <img
                                    key={att.id}
                                    src={att.previewUrl}
                                    alt={att.name}
                                    referrerPolicy="no-referrer"
                                    className="h-24 w-24 object-cover rounded-lg border border-black/10 dark:border-white/10"
                                  />
                                ) : (
                                  <span
                                    key={att.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/70 dark:bg-black/25 text-xs font-mono"
                                  >
                                    <FileIcon className={ICON_SIZES.xs} />
                                    {att.name}
                                  </span>
                                )
                              )}
                            </div>
                          )}
                          {msg.content}
                        </div>
                      )}
                      <div className="flex items-center justify-end gap-2 px-1 text-[11px] text-slate-400">
                        <span className="tabular-nums">{formatTime(msg.timestamp)}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditingText(msg.content);
                          }}
                          className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer inline-flex items-center gap-1"
                        >
                          <EditIcon className="w-3 h-3" />
                          Edit
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-[#848d9e]">
                        <span className="font-semibold text-slate-800 dark:text-[#eceef2]">
                          APK Agent
                        </span>
                        {msg.modelLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{msg.modelLabel}</span>
                          </>
                        )}
                        {Boolean(msg.screenshotsAnalyzed && msg.screenshotsAnalyzed > 0) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-teal-700 dark:text-teal-400 font-medium">
                              {msg.screenshotsAnalyzed} screenshot(s) inspected
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatTime(msg.timestamp)}</span>
                      </div>

                      {msg.diagnosis && !msg.error && (
                        <div className="rounded-xl p-3.5 border border-teal-500/25 bg-teal-500/5 text-xs space-y-1">
                          <div className="font-semibold text-teal-800 dark:text-teal-300">
                            Diagnosis
                          </div>
                          <p className="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                            {msg.diagnosis}
                          </p>
                        </div>
                      )}

                      <div className={msg.error ? 'rounded-xl p-3.5 border border-red-500/30 bg-red-500/10' : ''}>
                        <SafeMarkdownRenderer
                          content={msg.content}
                          onCopyCode={() => onNotify('Copied.')}
                          onOpenCode={(code, lang) => {
                            const ext = inferExtFromLang(lang);
                            setViewerFile({
                              path: `patch.${ext}`,
                              content: code,
                              source: 'project',
                              readOnly: false,
                            });
                          }}
                        />
                      </div>

                      {msg.appliedPatches && msg.appliedPatches.length > 0 && (
                        <div className={`rounded-xl p-3 space-y-1.5 text-xs ${UI_TOKENS.surface}`}>
                          <div className="font-semibold text-slate-800 dark:text-[#eceef2]">
                            Source Patches Applied ({msg.appliedPatches.length})
                          </div>
                          {msg.appliedPatches.map((patch, pIdx) => (
                            <div
                              key={`${patch.path}-${pIdx}`}
                              className="flex flex-wrap items-baseline justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-[#2a2f3b] first:border-t-0 first:pt-0"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  const match = msg.codeFiles?.find((cf) => cf.path === patch.path);
                                  if (match) {
                                    setViewerFile({
                                      path: match.path,
                                      content: match.content,
                                      source: 'project',
                                      readOnly: true,
                                    });
                                  }
                                }}
                                className="font-mono text-[11px] text-teal-700 dark:text-teal-400 hover:underline text-left cursor-pointer"
                              >
                                {patch.path}
                              </button>
                              <span className="text-[11px] text-slate-500 dark:text-[#848d9e]">
                                {patch.reason}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Quiet message utilities (no APK workflow toolbar buttons in the middle) */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11.5px] text-slate-500 dark:text-[#848d9e]">
                        {!msg.error && msg.projectId && activeProject && (
                          <button
                            type="button"
                            onClick={() => onExportAndroidZip(activeProject)}
                            className={UI_TOKENS.btnSecondary}
                          >
                            <DownloadIcon className={ICON_SIZES.xs} />
                            <span>Export ZIP</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(msg.content).catch(() => undefined);
                            onNotify('Copied response.');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          <CopyIcon className={ICON_SIZES.xs} />
                          <span>Copy</span>
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => handleRegenerate(idx)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] hover:text-slate-900 dark:hover:text-white disabled:opacity-40 cursor-pointer"
                        >
                          <RegenIcon className={ICON_SIZES.xs} />
                          <span>Retry</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-[#9ca3af] py-2">
              <LoadingIcon className={`${ICON_SIZES.sm} animate-spin text-teal-600 dark:text-teal-400`} />
              <span>{streamingLabel}</span>
            </div>
          )}
        </div>
      </div>

      {showScrollBtn && (
        <button
          type="button"
          onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })}
          className="absolute right-4 sm:right-8 bottom-40 z-20 h-9 w-9 rounded-full border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#1e222b] text-slate-700 dark:text-[#eceef2] shadow-md flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#2a2f3b] cursor-pointer"
          aria-label="Scroll to latest message"
        >
          <ScrollDownIcon className={ICON_SIZES.sm} />
        </button>
      )}

      {/* BOTTOM REGION (Fixed, Always Open): Multiline Instruction TXT Input + Visible SEND Button */}
      <div
        className="shrink-0 border-t border-slate-200 dark:border-[#2a2f3b] px-3 sm:px-6 pt-2.5 pb-safe bg-white dark:bg-[#111318]"
        style={composerBottomInset > 0 ? { paddingBottom: `${composerBottomInset + 8}px` } : undefined}
      >
        <div className="max-w-[960px] mx-auto space-y-2">
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 pl-1.5 pr-1.5 py-1 rounded-xl border border-slate-200 dark:border-[#2a2f3b] bg-slate-50 dark:bg-[#181b22] text-xs"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-lg object-cover"
                    />
                  ) : (
                    <FileIcon className={`${ICON_SIZES.xs} text-slate-400 ml-1`} />
                  )}
                  <span className="max-w-[140px] truncate font-mono text-[11px]">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAttachment(att.id)}
                    className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                    aria-label={`Remove ${att.name}`}
                  >
                    <CloseIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {attachError && (
            <div className="px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
              <span>{attachError}</span>
              <button type="button" onClick={() => setAttachError(null)} className="cursor-pointer">
                <CloseIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="rounded-xl border border-slate-300 dark:border-[#323846] bg-slate-50 dark:bg-[#181b22] focus-within:border-teal-500 transition-colors">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (sendOnEnter && e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void executePrompt(input, attachments);
                }
              }}
              rows={2}
              aria-label="APK instruction input"
              placeholder={
                aiMode === 'apk-fix'
                  ? 'Type fix instructions, paste error log, or attach screenshot…'
                  : aiMode === 'apk-update'
                    ? activeProject
                      ? `Type update instructions for ${activeProject.name}…`
                      : 'Select an APK project or type instructions…'
                    : aiMode === 'offline'
                      ? 'Offline APK engine — describe your app…'
                      : 'Type instructions to create a new Android APK…'
              }
              className="w-full px-3.5 pt-2.5 pb-1.5 bg-transparent text-[14px] leading-relaxed text-slate-900 dark:text-[#eceef2] placeholder:text-slate-400 dark:placeholder:text-[#6b7280] focus:outline-none resize-none min-h-[60px] max-h-[160px]"
            />

            <div className="px-2.5 pb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    hasImageAttached
                      ? 'bg-teal-500/15 text-teal-800 dark:text-teal-300'
                      : 'text-slate-700 dark:text-[#d1d5db] hover:bg-slate-200/70 dark:hover:bg-[#232833]'
                  }`}
                  title="Attach screenshot of APK error, GUI, tool, or logic issue"
                  aria-label="Attach screenshot"
                >
                  <ImageIcon className={ICON_SIZES.sm} />
                  <span className="hidden sm:inline">Screenshot</span>
                </button>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleAttachFiles(e.target.files);
                    e.target.value = '';
                  }}
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`${UI_TOKENS.iconBtn} shrink-0`}
                  title="Attach build log, XML, Kotlin, or Gradle file"
                  aria-label="Attach log or file"
                >
                  <AttachIcon className={ICON_SIZES.sm} />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".log,.txt,.xml,.kt,.java,.gradle,.kts,.json,.md,.properties"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleAttachFiles(e.target.files);
                    e.target.value = '';
                  }}
                />

                <div ref={modeRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowModeMenu((v) => !v)}
                    className={`min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      aiMode === 'offline'
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : aiMode === 'apk-fix'
                          ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                          : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-200/70 dark:hover:bg-[#232833]'
                    }`}
                  >
                    <span>{activeModeObj.label}</span>
                    <ChevronDownIcon className="w-3 h-3" />
                  </button>
                  {showModeMenu && (
                    <div className="absolute bottom-full left-0 mb-2 w-72 rounded-2xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#1e222b] shadow-xl p-1.5 z-40">
                      {AI_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setAiMode(opt.id);
                            onChangeMode(opt.id);
                            if (opt.id === 'apk-create') setPrimaryChoice('create');
                            else if (opt.id === 'apk-update' || opt.id === 'apk-fix') setPrimaryChoice('update');
                            setShowModeMenu(false);
                          }}
                          className={`w-full px-3 py-2.5 rounded-xl text-left cursor-pointer ${
                            aiMode === opt.id
                              ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                              : 'hover:bg-slate-100 dark:hover:bg-[#2a2f3b] text-slate-800 dark:text-[#eceef2]'
                          }`}
                        >
                          <div className="text-xs font-semibold">{opt.label}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#848d9e] mt-0.5">
                            {opt.description}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {(aiMode === 'apk-create' || aiMode === 'offline') && (
                  <button
                    type="button"
                    onClick={() => setLanguage((l) => (l === 'kotlin' ? 'java' : 'kotlin'))}
                    className="min-h-[34px] px-2 py-1 text-[11px] font-mono rounded-lg border border-slate-200 dark:border-[#2a2f3b] text-slate-600 dark:text-[#b4bac6] whitespace-nowrap shrink-0 cursor-pointer"
                    title="Switch generated Android language"
                  >
                    {language === 'kotlin' ? 'Kotlin' : 'Java'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenBuildCenter}
                  className="hidden sm:inline-flex min-h-[34px] px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-[#848d9e] hover:text-teal-700 dark:hover:text-teal-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  GitHub
                </button>
              </div>

              {sending ? (
                <button
                  type="button"
                  onClick={stopGeneration}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-85 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                  aria-label="Stop APK Agent"
                >
                  <StopIcon className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim() && attachments.length === 0}
                  onClick={() => void executePrompt(input, attachments)}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 dark:hover:bg-teal-500 disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  aria-label="Send to APK Agent"
                >
                  <SendIcon className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              )}
            </div>
          </div>

          {backendOnline === false && (
            <p className="text-[11px] text-center text-amber-700 dark:text-amber-300">
              Backend unreachable — switch to Offline Engine or reconnect server for screenshot vision.
            </p>
          )}
        </div>
      </div>

      {viewerFile && (
        <UniversalFileViewer
          asModal
          filePath={viewerFile.path}
          locationLabel={activeProject?.name || 'APK Patch'}
          content={viewerFile.content}
          readOnly
          initialMode="read"
          onClose={() => setViewerFile(null)}
          onCopyNotify={onNotify}
        />
      )}
    </div>
  );
};
