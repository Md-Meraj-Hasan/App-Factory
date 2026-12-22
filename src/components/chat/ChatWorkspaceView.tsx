import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AndroidProject, CodeLanguage, ModuleId } from '../../types/factory';
import {
  AI_MODE_OPTIONS,
  ChatAiMode,
  ChatAttachmentMeta,
  ChatConversation,
  ChatMessage,
} from '../../services/chatStore';
import { FACTORY_TOOLS, FactoryToolDefinition } from '../../data/toolsCatalog';
import { getApiJson, getApiUrl } from '../../services/aiClient';
import {
  AgentApiPayload,
  buildLocalAgentResponse,
} from '../../services/localAgentEngine';
import {
  analyzeProjectSecurity,
  generateProjectFiles,
  runProjectQualityAudit,
} from '../../services/androidGenerator';
import { parseDiagnosticLog } from '../../services/agentRepairService';
import {
  probeLocalInferenceServer,
  runLocalServerInference,
} from '../../services/programmingWorkspaceService';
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
  FileOpenDialog,
  FileOpenEntry,
  SafeMarkdownRenderer,
  UniversalFileViewer,
} from '../universal';
import { BuildStatusCard } from './BuildStatusCard';

export interface AvailableModelOption {
  id: string;
  label: string;
  provider: string;
  kind: 'auto' | 'online' | 'local-server' | 'offline-engine';
  available: boolean;
  statusDetail: string;
}

interface ChatWorkspaceViewProps {
  conversation: ChatConversation;
  activeProject: AndroidProject | null;
  defaultAiMode: ChatAiMode;
  selectedModelId: string;
  sendOnEnter: boolean;
  onChangeMode: (mode: ChatAiMode) => void;
  onChangeModel: (modelId: string) => void;
  onUpdateConversation: (next: ChatConversation) => void;
  onCreateProjectFromAgent: (project: AndroidProject) => void;
  onUpdateProject: (project: AndroidProject) => void;
  onNavigate: (module: ModuleId) => void;
  onLaunchTool: (tool: FactoryToolDefinition) => void;
  onNotify: (msg: string) => void;
}

const SUPPORTED_TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'json', 'xml', 'kt', 'java', 'py', 'js', 'jsx',
  'ts', 'tsx', 'html', 'css', 'yml', 'yaml', 'gradle', 'kts', 'properties',
  'sql', 'sh', 'log', 'csv', 'toml', 'ini', 'cfg', 'env',
]);
const SUPPORTED_IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

function inferExtFromLang(lang: string): string {
  const map: Record<string, string> = {
    kotlin: 'kt', kt: 'kt', java: 'java', python: 'py', py: 'py',
    typescript: 'ts', ts: 'ts', tsx: 'tsx', javascript: 'js', js: 'js',
    xml: 'xml', json: 'json', markdown: 'md', md: 'md', sql: 'sql',
    gradle: 'kts', yaml: 'yml', yml: 'yml', html: 'html', css: 'css',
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

export const ChatWorkspaceView: React.FC<ChatWorkspaceViewProps> = ({
  conversation,
  activeProject,
  defaultAiMode,
  selectedModelId,
  sendOnEnter,
  onChangeMode,
  onChangeModel,
  onUpdateConversation,
  onCreateProjectFromAgent,
  onUpdateProject,
  onNavigate,
  onLaunchTool,
  onNotify,
}) => {
  const [input, setInput] = useState('');
  const [aiMode, setAiMode] = useState<ChatAiMode>(defaultAiMode);
  const [language, setLanguage] = useState<CodeLanguage>('kotlin');
  const [sending, setSending] = useState(false);
  const [streamingLabel, setStreamingLabel] = useState('Thinking…');
  const [attachments, setAttachments] = useState<ChatAttachmentMeta[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showModelMenu, setShowModelMenu] = useState(false);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [composerBottomInset, setComposerBottomInset] = useState(0);
  const [models, setModels] = useState<AvailableModelOption[]>([
    {
      id: 'auto',
      label: 'Auto',
      provider: 'Nice App Factory',
      kind: 'auto',
      available: true,
      statusDetail: 'Uses configured online model or offline generator',
    },
    {
      id: 'local-blueprint',
      label: 'Offline Developer Engine',
      provider: 'Local (Built-in)',
      kind: 'offline-engine',
      available: true,
      statusDetail: 'Deterministic Android codegen & log parser (no internet)',
    },
  ]);
  const [viewerFile, setViewerFile] = useState<FileOpenEntry | null>(null);
  const [openFileDialog, setOpenFileDialog] = useState(false);
  const [tempSessionId] = useState<string>(() => createTempSessionId('chat'));
  const tempItemsRef = useRef<TempAttachmentItem[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const generationIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const toolsRef = useRef<HTMLDivElement | null>(null);
  const modelRef = useRef<HTMLDivElement | null>(null);
  const modeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAiMode(defaultAiMode);
  }, [defaultAiMode]);

  // Discover genuinely available online and local models
  const discoverModels = useCallback(async () => {
    const next: AvailableModelOption[] = [
      {
        id: 'auto',
        label: 'Auto',
        provider: 'Nice App Factory',
        kind: 'auto',
        available: true,
        statusDetail: 'Selects best available provider',
      },
    ];

    const status = await getApiJson<{ connected: boolean }>('/api/auth/status');
    next.push({
      id: 'gemini-helium',
      label: 'Gemini Online',
      provider: 'Configured Backend',
      kind: 'online',
      available: status.ok,
      statusDetail: status.ok
        ? 'Backend reachable (uses server GEMINI_API_KEY)'
        : 'Backend unreachable',
    });

    try {
      const savedLocalUrl = localStorage.getItem('naf_offline_server_url') || '';
      if (savedLocalUrl.trim()) {
        const probe = await probeLocalInferenceServer(savedLocalUrl.trim());
        if (probe.reachable && probe.models.length > 0) {
          for (const modelName of probe.models) {
            next.push({
              id: `local:${modelName}`,
              label: modelName,
              provider: probe.provider === 'ollama' ? 'Ollama (Local)' : 'llama.cpp (Local)',
              kind: 'local-server',
              available: true,
              statusDetail: `${probe.endpoint}${probe.latencyMs ? ` · ${probe.latencyMs}ms` : ''}`,
            });
          }
        } else {
          next.push({
            id: 'local-server-offline',
            label: 'Local AI Server',
            provider: probe.endpointScope,
            kind: 'local-server',
            available: false,
            statusDetail: probe.error || 'Offline or no models loaded',
          });
        }
      }
    } catch {
      // Ignore probe error
    }

    next.push({
      id: 'local-blueprint',
      label: 'Offline Developer Engine',
      provider: 'Local (Built-in)',
      kind: 'offline-engine',
      available: true,
      statusDetail: 'Deterministic Android generator & log parser (works offline)',
    });

    setModels(next);
  }, []);

  useEffect(() => {
    void discoverModels();
  }, [discoverModels]);

  // Keep composer above mobile keyboard using visualViewport
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const onResize = () => {
      const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setComposerBottomInset(offset > 40 ? offset : 0);
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  // Close menus on outside click / Escape
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) setShowToolsMenu(false);
      if (modelRef.current && !modelRef.current.contains(e.target as Node)) setShowModelMenu(false);
      if (modeRef.current && !modeRef.current.contains(e.target as Node)) setShowModeMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowToolsMenu(false);
        setShowModelMenu(false);
        setShowModeMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  // Clean up temporary uploaded attachments on unmount / tab close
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

  // Auto-resize composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  // Auto-scroll on new messages
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [conversation.messages.length, sending]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBtn(distance > 180);
  };

  const projectFiles = useMemo<FileOpenEntry[]>(() => {
    if (!activeProject) return [];
    return generateProjectFiles(activeProject).map((f) => ({
      path: f.path,
      content: f.content,
      source: 'project',
      readOnly: false,
    }));
  }, [activeProject]);

  const handleAttachFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setAttachError(null);
    const added: ChatAttachmentMeta[] = [];

    for (const file of Array.from(fileList)) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (SUPPORTED_IMAGE_EXT.has(ext)) {
        const res = await attachFileToTempSession(tempSessionId, file);
        if (!res.ok) {
          setAttachError(res.error);
          continue;
        }
        tempItemsRef.current.push(res.item);
        added.push({
          id: res.item.id,
          name: file.name,
          size: file.size,
          kind: 'image',
          previewUrl: res.item.previewUrl,
        });
      } else if (SUPPORTED_TEXT_EXT.has(ext)) {
        if (file.size > 1024 * 1024) {
          setAttachError(`"${file.name}" exceeds 1 MB text attachment limit.`);
          continue;
        }
        try {
          const text = await file.text();
          added.push({
            id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            size: file.size,
            kind: ext === 'txt' || ext === 'md' || ext === 'csv' ? 'document' : 'code',
            textPreview: text.slice(0, 6000),
          });
        } catch {
          setAttachError(`Could not read "${file.name}" as UTF-8 text.`);
        }
      } else {
        setAttachError(
          `Unsupported file format: "${file.name}". Supported: PNG/JPG/WebP/GIF images and UTF-8 text, Markdown, JSON, XML, or source code files.`
        );
      }
    }

    if (added.length > 0) setAttachments((prev) => [...prev, ...added]);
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
    setStreamingLabel('Thinking…');
    onNotify('Generation stopped.');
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
    if (!trimmed && msgAttachments.length === 0) return;
    if (sending) return;

    const myGenId = ++generationIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      content: trimmed || '(Attached files for analysis)',
      timestamp: new Date().toISOString(),
      mode: aiMode,
      projectId: activeProject?.id || null,
      attachments: msgAttachments.length > 0 ? msgAttachments : undefined,
    };

    const nextMessages = [...(baseMessagesOverride ?? conversation.messages), userMsg];
    const nextTitle =
      (baseMessagesOverride ?? conversation.messages).length === 0
        ? (trimmed || msgAttachments[0]?.name || 'New chat').slice(0, 48)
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
    setStreamingLabel(
      aiMode === 'offline' ? 'Running locally (no network)…' : 'Thinking…'
    );

    const attachedTextContext = msgAttachments
      .filter((a) => a.textPreview)
      .map((a) => `\n--- Attached file: ${a.name} ---\n${a.textPreview}\n`)
      .join('');
    const promptWithContext = `${trimmed}${attachedTextContext}`.trim();

    try {
      // 1. Project Analysis mode — real deterministic audit of active project
      if (aiMode === 'analysis' && activeProject) {
        const files = generateProjectFiles(activeProject);
        const security = analyzeProjectSecurity(activeProject, files);
        const quality = runProjectQualityAudit(activeProject, files);
        const passed = quality.filter((q) => q.status === 'passed').length;
        const critical = security.filter((s) => s.severity === 'critical').length;
        const warnings = security.filter((s) => s.severity === 'warning').length;
        const summary = [
          `## Project Analysis: ${activeProject.name}`,
          `- **Package:** \`${activeProject.packageName}\` (${activeProject.language})`,
          `- **Files:** ${files.length} · **Screens:** ${activeProject.screens.length} · **Tables:** ${activeProject.tables.length}`,
          `- **Quality Audit:** ${passed}/${quality.length} checks passed`,
          `- **Security Scan:** ${critical} critical, ${warnings} warning(s)`,
          '',
          '### Key Findings',
          ...security.slice(0, 6).map((s) => `- **${s.severity.toUpperCase()}:** ${s.title} — ${s.detail}`),
          ...(security.length === 0 ? ['- No static security issues detected.'] : []),
        ].join('\n');
        if (myGenId !== generationIdRef.current) return;
        appendAssistantMessage(nextMessages, {
          content: summary,
          mode: aiMode,
          modelLabel: 'Deterministic Project Analyzer',
          source: 'tool',
          projectId: activeProject.id,
        });
        return;
      }

      // 2. Debugging mode with log text — parse real errors immediately
      if (
        aiMode === 'debugging' &&
        /\b(error:|e:|exception|unresolved reference|manifest merger|gradle|aapt|failed)\b/i.test(promptWithContext)
      ) {
        const parsed = parseDiagnosticLog(promptWithContext);
        const content = [
          `## Log Analysis`,
          `- **Category:** ${parsed.category}`,
          `- **Detected File:** ${parsed.filePath ? `\`${parsed.filePath}\`` : 'Not identified in log'}${parsed.line ? ` (line ${parsed.line})` : ''}`,
          `- **First Error:** ${parsed.firstError}`,
          `- **Root Cause Hint:** ${parsed.rootCauseHint}`,
          ...(parsed.excerpt
            ? ['', '### Relevant Log Excerpt', '```log', parsed.excerpt, '```']
            : []),
          '',
          'Open **Build & Repair** to read the affected source file and apply a verified patch.',
        ].join('\n');
        if (myGenId !== generationIdRef.current) return;
        appendAssistantMessage(nextMessages, {
          content,
          mode: aiMode,
          modelLabel: 'Diagnostic Log Parser',
          source: 'tool',
          projectId: activeProject?.id || null,
        });
        return;
      }

      // 3. Explicit Offline AI OR explicit local model — NEVER call cloud AI!
      if (aiMode === 'offline' || selectedModelId === 'local-blueprint' || selectedModelId.startsWith('local:')) {
        const savedLocalUrl = (() => {
          try {
            return localStorage.getItem('naf_offline_server_url') || '';
          } catch {
            return '';
          }
        })();

        if (selectedModelId.startsWith('local:') && savedLocalUrl) {
          const modelName = selectedModelId.slice('local:'.length);
          const providerKind: 'ollama' | 'llamacpp' =
            models.find((m) => m.id === selectedModelId)?.provider.toLowerCase().includes('llama')
              ? 'llamacpp'
              : 'ollama';
          const localRes = await runLocalServerInference({
            endpoint: savedLocalUrl,
            provider: providerKind,
            model: modelName,
            task: aiMode === 'debugging' ? 'fix' : 'generate',
            prompt: promptWithContext,
            activeFilePath: activeProject
              ? `app/src/main/java/${activeProject.packageName.replace(/\./g, '/')}/MainActivity.kt`
              : 'main.kt',
            selectedCode: '',
            files: activeProject
              ? generateProjectFiles(activeProject).slice(0, 3).map((f) => ({ path: f.path, content: f.content.slice(0, 3500) }))
              : [],
            signal: controller.signal,
          });
          if (myGenId !== generationIdRef.current) return;
          if (!localRes.ok) {
            appendAssistantMessage(nextMessages, {
              content: `**Offline AI error (did NOT fall back to cloud):** ${localRes.error}`,
              mode: 'offline',
              modelLabel: modelName,
              source: 'local',
              error: true,
            });
            return;
          }
          const codeFiles = localRes.data.changes.map((c) => ({
            path: c.path,
            language: inferExtFromLang(c.path.split('.').pop() || 'txt'),
            content: c.content,
          }));
          const md = [
            localRes.data.summary,
            ...codeFiles.flatMap((cf) => ['', `### \`${cf.path}\``, `\`\`\`${cf.language}`, cf.content, '```']),
          ].join('\n');
          appendAssistantMessage(nextMessages, {
            content: md,
            mode: 'offline',
            modelLabel: localRes.data.modelLabel || modelName,
            source: 'local',
            codeFiles: codeFiles.length > 0 ? codeFiles : undefined,
          });
          return;
        }

        // Built-in deterministic offline generator (strictly zero network requests)
        const payload = buildLocalAgentResponse(
          promptWithContext,
          activeProject && /\b(update|modify|change|add|fix|edit)\b/i.test(trimmed) ? 'modify' : 'create',
          language,
          activeProject
        );
        if (myGenId !== generationIdRef.current) return;
        const spec = payload.spec;
        let savedProjectId: string | null = activeProject?.id || null;
        if (aiMode === 'apk') {
          const mapped: AndroidProject = {
            ...(activeProject && /\b(update|modify|change|add|fix|edit)\b/i.test(trimmed)
              ? activeProject
              : {
                  id: `proj-${Date.now()}`,
                  fileOverrides: {},
                  snapshots: [],
                  revisions: [],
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
                }),
            name: spec.name,
            packageName: spec.packageName,
            summary: spec.summary,
            description: spec.summary,
            language,
            minSdk: spec.minSdk || 24,
            targetSdk: spec.targetSdk || 35,
            primaryColor: spec.primaryColor || '#0D9488',
            secondaryColor: spec.secondaryColor,
            navigationType: spec.navigationType,
            domainCategory: spec.domainCategory,
            storageStrategy: spec.storageStrategy,
            deviceCompatibility: spec.deviceCompatibility,
            permissionNotes: spec.permissionNotes,
            dependenciesRationale: spec.dependenciesRationale,
            knownLimitations: spec.knownLimitations,
            toolsIncluded: spec.toolsIncluded,
            sampleItems: spec.sampleItems,
            planApproved: true,
            features: spec.features || [],
            architectureNotes: spec.architectureNotes || [],
            plugins: spec.plugins || [],
            screens: (spec.screens || []).map((s, si) => ({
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
            })),
            tables: (spec.tables || []).map((t, ti) => ({
              id: `tbl-${Date.now()}-${ti}`,
              name: t.name,
              tableName: t.tableName,
              columns: (t.columns || []).map((col, ci) => ({
                id: `col-${Date.now()}-${ti}-${ci}`,
                ...col,
              })),
            })),
            workflows: (spec.workflows || []).map((w, wi) => ({
              id: `wf-${Date.now()}-${wi}`,
              ...w,
            })),
            updatedAt: new Date().toISOString(),
          };
          savedProjectId = mapped.id;
          if (activeProject && /\b(update|modify|change|add|fix|edit)\b/i.test(trimmed)) {
            onUpdateProject(mapped);
          } else {
            onCreateProjectFromAgent(mapped);
          }
        }
        const md = [
          `**${payload.actionTaken}**`,
          '',
          `Project: **${spec.name}** (\`${spec.packageName}\`) · ${spec.screens.length} screen(s) · ${spec.tables.length} table(s)`,
          '',
          ...(payload.agentSteps || []).slice(0, 6).map((s) => `- ${s}`),
          '',
          '_Generated offline with the built-in deterministic engine. No cloud API was called._',
        ].join('\n');
        appendAssistantMessage(nextMessages, {
          content: md,
          mode: 'offline',
          modelLabel: 'Offline Developer Engine',
          source: 'local',
          projectId: savedProjectId,
        });
        return;
      }

      // 4. Online / Auto AI routing via backend (with AbortSignal for real Stop!)
      const isApkIntent =
        aiMode === 'apk' ||
        /\b(create|build|generate|make)\b.*\b(app|apk|android)\b/i.test(trimmed);

      const endpoint = isApkIntent ? '/api/ai/agent' : '/api/ai/workspace';
      const body = isApkIntent
        ? {
            command: promptWithContext,
            mode: activeProject && /\b(modify|update|change|add|edit|fix)\b/i.test(trimmed) ? 'modify' : 'create',
            language,
            activeProject: activeProject || null,
          }
        : {
            mode: 'online',
            task: aiMode === 'debugging' ? 'fix' : 'generate',
            instruction: `${activeProject?.instructions ? `[Project instructions: ${activeProject.instructions}]\n` : ''}${promptWithContext}`,
            files: activeProject
              ? generateProjectFiles(activeProject).slice(0, 4).map((f) => ({ path: f.path, content: f.content.slice(0, 4000) }))
              : [],
          };

      const response = await fetch(getApiUrl(endpoint), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(body),
      });
      if (myGenId !== generationIdRef.current) return;

      const raw = await response.text();
      let parsed: any = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = null;
      }

      if (!response.ok || !parsed) {
        if (aiMode === 'auto') {
          const fallback = buildLocalAgentResponse(promptWithContext, 'create', language, activeProject);
          appendAssistantMessage(nextMessages, {
            content: [
              `Online backend unavailable (${parsed?.error || `HTTP ${response.status}`}). **Auto mode switched to Offline Developer Engine:**`,
              '',
              `**${fallback.actionTaken}**`,
              ...(fallback.agentSteps || []).slice(0, 5).map((s) => `- ${s}`),
            ].join('\n'),
            mode: aiMode,
            modelLabel: 'Offline Developer Engine (auto-fallback)',
            source: 'local',
          });
          return;
        }
        appendAssistantMessage(nextMessages, {
          content: `**Request failed:** ${parsed?.error || `Server returned HTTP ${response.status}`}`,
          mode: aiMode,
          modelLabel: 'Gemini Online',
          source: 'cloud',
          error: true,
        });
        return;
      }

      if (isApkIntent) {
        const agentPayload = parsed as AgentApiPayload;
        const spec = agentPayload.spec;
        let savedProjectId: string | null = activeProject?.id || null;
        if (spec) {
          const isModify = Boolean(activeProject && /\b(modify|update|change|add|edit|fix)\b/i.test(trimmed));
          const mapped: AndroidProject = {
            ...(isModify && activeProject
              ? activeProject
              : {
                  id: `proj-${Date.now()}`,
                  fileOverrides: {},
                  snapshots: [],
                  revisions: [],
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
                }),
            name: spec.name,
            packageName: spec.packageName,
            summary: spec.summary,
            description: spec.summary,
            language,
            minSdk: spec.minSdk || 24,
            targetSdk: spec.targetSdk || 35,
            primaryColor: spec.primaryColor || '#0D9488',
            secondaryColor: spec.secondaryColor,
            navigationType: spec.navigationType,
            domainCategory: spec.domainCategory,
            storageStrategy: spec.storageStrategy,
            deviceCompatibility: spec.deviceCompatibility,
            permissionNotes: spec.permissionNotes,
            dependenciesRationale: spec.dependenciesRationale,
            knownLimitations: spec.knownLimitations,
            toolsIncluded: spec.toolsIncluded,
            sampleItems: spec.sampleItems,
            planApproved: true,
            features: spec.features || [],
            architectureNotes: spec.architectureNotes || [],
            plugins: spec.plugins || [],
            screens: (spec.screens || []).map((s, si) => ({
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
            })),
            tables: (spec.tables || []).map((t, ti) => ({
              id: `tbl-${Date.now()}-${ti}`,
              name: t.name,
              tableName: t.tableName,
              columns: (t.columns || []).map((col, ci) => ({
                id: `col-${Date.now()}-${ti}-${ci}`,
                ...col,
              })),
            })),
            workflows: (spec.workflows || []).map((w, wi) => ({
              id: `wf-${Date.now()}-${wi}`,
              ...w,
            })),
            updatedAt: new Date().toISOString(),
          };
          savedProjectId = mapped.id;
          if (isModify) onUpdateProject(mapped);
          else onCreateProjectFromAgent(mapped);
        }
        const md = [
          `**${agentPayload.actionTaken || 'Android project updated'}**`,
          spec
            ? `Project: **${spec.name}** (\`${spec.packageName}\`) · ${spec.screens.length} screen(s)`
            : '',
          '',
          ...(agentPayload.agentSteps || []).slice(0, 8).map((s) => `- ${s}`),
        ].filter(Boolean).join('\n');
        appendAssistantMessage(nextMessages, {
          content: md,
          mode: aiMode,
          modelLabel: agentPayload.source === 'cloud' ? 'Gemini Online' : 'Offline Developer Engine',
          source: agentPayload.source === 'cloud' ? 'cloud' : 'local',
          projectId: savedProjectId,
        });
      } else {
        const codeFiles = Array.isArray(parsed.changes)
          ? parsed.changes.map((c: { path: string; content: string }) => ({
              path: c.path,
              language: inferExtFromLang(c.path.split('.').pop() || 'txt'),
              content: c.content || '',
            }))
          : [];
        const parts = [
          parsed.summary || 'Response received.',
          ...(Array.isArray(parsed.issues) && parsed.issues.length > 0
            ? [
                '',
                '### Issues Found',
                ...parsed.issues.map((iss: { title: string; cause: string; line?: number }) =>
                  `- ${iss.line ? `Line ${iss.line}: ` : ''}**${iss.title}** — ${iss.cause}`
                ),
              ]
            : []),
          ...codeFiles.flatMap((cf: { path: string; language: string; content: string }) => [
            '',
            `### \`${cf.path}\``,
            `\`\`\`${cf.language}`,
            cf.content,
            '```',
          ]),
        ];
        appendAssistantMessage(nextMessages, {
          content: parts.join('\n'),
          mode: aiMode,
          modelLabel: parsed.modelLabel || 'Gemini Online',
          source: 'cloud',
          codeFiles: codeFiles.length > 0 ? codeFiles : undefined,
        });
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || myGenId !== generationIdRef.current) {
        appendAssistantMessage(nextMessages, {
          content: '_Generation stopped by user._',
          mode: aiMode,
          stopped: true,
        });
        return;
      }
      appendAssistantMessage(nextMessages, {
        content: `**Error:** ${err instanceof Error ? err.message : 'Request failed.'}`,
        mode: aiMode,
        error: true,
      });
    } finally {
      if (myGenId === generationIdRef.current) {
        abortRef.current = null;
        setSending(false);
        setStreamingLabel('Thinking…');
      }
    }
  };

  const handleSaveCodeToProject = (code: string, suggestedPath: string) => {
    if (!activeProject) {
      onNotify('Create or select a project first to save code files.');
      return;
    }
    onUpdateProject({
      ...activeProject,
      fileOverrides: {
        ...activeProject.fileOverrides,
        [suggestedPath]: code,
      },
      updatedAt: new Date().toISOString(),
    });
    onNotify(`Saved ${suggestedPath} to ${activeProject.name}.`);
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

  const handleToolSelect = (tool: FactoryToolDefinition) => {
    setShowToolsMenu(false);
    if (tool.action === 'chat-prompt') {
      if (tool.chatMode) setAiMode(tool.chatMode);
      textareaRef.current?.focus();
      onNotify(`${tool.label} active — ${tool.promptPlaceholder || 'enter your prompt.'}`);
      return;
    }
    if (tool.action === 'attach-image') {
      if (tool.chatMode) setAiMode(tool.chatMode);
      imageInputRef.current?.click();
      return;
    }
    if (tool.action === 'attach-doc') {
      if (tool.chatMode) setAiMode(tool.chatMode);
      fileInputRef.current?.click();
      return;
    }
    if (tool.action === 'open-file') {
      setOpenFileDialog(true);
      return;
    }
    if (tool.action === 'run-analysis') {
      if (!activeProject) {
        onNotify('Select or create a project first to analyze it.');
        return;
      }
      setAiMode('analysis');
      void executePrompt(`Analyze project ${activeProject.name}`, []);
      return;
    }
    onLaunchTool(tool);
  };

  const activeModeObj = AI_MODE_OPTIONS.find((m) => m.id === aiMode) || AI_MODE_OPTIONS[0];
  const activeModelObj = models.find((m) => m.id === selectedModelId) || models[0];

  const SendIcon = ACTION_ICONS.send;
  const StopIcon = ACTION_ICONS.stop;
  const AttachIcon = ACTION_ICONS.attach;
  const ToolsIcon = ACTION_ICONS.tools;
  const CopyIcon = ACTION_ICONS.copy;
  const RegenIcon = ACTION_ICONS.regenerate;
  const EditIcon = ACTION_ICONS.edit;
  const ShareIcon = ACTION_ICONS.share;
  const SaveIcon = ACTION_ICONS.save;
  const ScrollDownIcon = ACTION_ICONS.scrollDown;
  const ChevronDownIcon = ACTION_ICONS.chevronDown;
  const LoadingIcon = ACTION_ICONS.loading;
  const CloseIcon = ACTION_ICONS.close;
  const FileIcon = ACTION_ICONS.file;

  return (
    <div
      className="flex flex-col h-[calc(100dvh-3.5rem)] min-h-0 relative"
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
      {/* Drag overlay */}
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-30 rounded-2xl border-2 border-dashed border-teal-500 bg-teal-500/10 flex items-center justify-center text-sm font-medium text-teal-700 dark:text-teal-300">
          Drop images, documents, or source code files to attach
        </div>
      )}

      {/* Conversation Scroll Area */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-3 sm:px-6 pt-4 pb-6"
      >
        <div className="max-w-[820px] mx-auto space-y-5">
          {activeProject && (
            <BuildStatusCard
              project={activeProject}
              onNavigate={onNavigate}
              onNotify={onNotify}
            />
          )}

          {conversation.messages.length === 0 ? (
            <div className="pt-8 sm:pt-14 pb-6 space-y-8 text-center">
              <div className="space-y-2.5 max-w-xl mx-auto">
                <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-[#eceef2] text-balance">
                  What Android app are we building?
                </h1>
                <p className="text-sm text-slate-500 dark:text-[#848d9e]">
                  Chat, write and review code in one Universal Editor, analyze real build logs, and ship APK projects with Nice App Factory.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left max-w-2xl mx-auto">
                {[
                  {
                    title: 'Create Android App',
                    desc: 'Generate Kotlin/Java screens, Room database, and Gradle KTS.',
                    icon: 'android' as const,
                    onClick: () => {
                      setAiMode('apk');
                      setInput('Create a clean offline Notes & Tasks Android app in Kotlin with Room database.');
                      textareaRef.current?.focus();
                    },
                  },
                  {
                    title: 'Programming Workspace',
                    desc: 'Open folders, edit code, and run offline or online AI assistance.',
                    icon: 'codeFile' as const,
                    onClick: () => onNavigate('workspace'),
                  },
                  {
                    title: 'Analyze Build Logs',
                    desc: 'Paste Gradle, Kotlin, Java, or AAPT logs to diagnose real errors.',
                    icon: 'terminal' as const,
                    onClick: () => {
                      setAiMode('debugging');
                      textareaRef.current?.focus();
                    },
                  },
                  {
                    title: 'Explore Tools',
                    desc: 'Access all 17 APK, manifest, dependency, GitHub, and file tools.',
                    icon: 'tools' as const,
                    onClick: () => setShowToolsMenu(true),
                  },
                ].map((card) => {
                  const Icon = ACTION_ICONS[card.icon];
                  return (
                    <button
                      key={card.title}
                      type="button"
                      onClick={card.onClick}
                      className={`p-4 rounded-xl transition-colors cursor-pointer hover:border-teal-500/50 text-left space-y-1.5 ${UI_TOKENS.surface}`}
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
                        <Icon className={`${ICON_SIZES.sm} text-teal-600 dark:text-teal-400`} />
                        <span>{card.title}</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-[#848d9e]">{card.desc}</p>
                    </button>
                  );
                })}
              </div>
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
                    <div className="max-w-[88%] sm:max-w-[78%] space-y-1.5">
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
                                    className="h-20 w-20 object-cover rounded-lg border border-black/10 dark:border-white/10"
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
                    <div className="w-full space-y-2">
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#848d9e]">
                        <span className="font-semibold text-slate-800 dark:text-[#eceef2]">
                          Nice App Factory
                        </span>
                        {msg.modelLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{msg.modelLabel}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatTime(msg.timestamp)}</span>
                      </div>

                      <div className={msg.error ? 'rounded-xl p-3.5 border border-red-500/30 bg-red-500/10' : ''}>
                        <SafeMarkdownRenderer
                          content={msg.content}
                          onCopyCode={() => onNotify('Code copied.')}
                          onOpenCode={(code, lang) => {
                            const ext = inferExtFromLang(lang);
                            setViewerFile({
                              path: `snippet.${ext}`,
                              content: code,
                              source: 'project',
                              readOnly: false,
                            });
                          }}
                        />
                      </div>

                      {/* Contextual Response Actions */}
                      <div className="flex flex-wrap items-center gap-1 pt-0.5 text-[11.5px] text-slate-500 dark:text-[#848d9e]">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(msg.content).catch(() => undefined);
                            onNotify('Copied response.');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          <CopyIcon className={ICON_SIZES.xs} />
                          <span>Copy</span>
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => handleRegenerate(idx)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] hover:text-slate-900 dark:hover:text-white disabled:opacity-40 cursor-pointer"
                        >
                          <RegenIcon className={ICON_SIZES.xs} />
                          <span>Regenerate</span>
                        </button>
                        {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                          <button
                            type="button"
                            onClick={() =>
                              void navigator.share({ title: 'Nice App Factory', text: msg.content }).catch(() => undefined)
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] cursor-pointer"
                          >
                            <ShareIcon className={ICON_SIZES.xs} />
                            <span>Share</span>
                          </button>
                        )}
                        {msg.content.includes('```') && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setViewerFile({
                                  path: msg.codeFiles?.[0]?.path || 'response.md',
                                  content: msg.codeFiles?.[0]?.content || msg.content,
                                  source: 'project',
                                  readOnly: false,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] cursor-pointer"
                            >
                              <SaveIcon className={ICON_SIZES.xs} />
                              <span>Open in Editor</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void executePrompt(`Explain this code clearly:\n${msg.content.slice(0, 2000)}`, [])}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] cursor-pointer"
                            >
                              <span>Explain code</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAiMode('debugging');
                                void executePrompt(`Review and fix any issues in this code:\n${msg.content.slice(0, 2000)}`, []);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] cursor-pointer"
                            >
                              <span>Fix code</span>
                            </button>
                          </>
                        )}
                        {!activeProject && !msg.error && (
                          <button
                            type="button"
                            onClick={() => {
                              setAiMode('apk');
                              void executePrompt(`Create an Android APK project based on:\n${msg.content.slice(0, 1200)}`, []);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-slate-200/70 dark:hover:bg-[#232833] cursor-pointer"
                          >
                            <span>Create APK project</span>
                          </button>
                        )}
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

      {/* Scroll to latest button */}
      {showScrollBtn && (
        <button
          type="button"
          onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })}
          className="absolute right-4 sm:right-8 bottom-36 z-20 h-9 w-9 rounded-full border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#1e222b] text-slate-700 dark:text-[#eceef2] shadow-md flex items-center justify-center hover:bg-slate-100 dark:hover:bg-[#2a2f3b] cursor-pointer"
          aria-label="Scroll to latest message"
        >
          <ScrollDownIcon className={ICON_SIZES.sm} />
        </button>
      )}

      {/* Fixed Bottom Chat Composer */}
      <div
        className="shrink-0 px-3 sm:px-6 pt-2 pb-safe bg-[#f8fafc] dark:bg-[#111318]"
        style={composerBottomInset > 0 ? { paddingBottom: `${composerBottomInset + 8}px` } : undefined}
      >
        <div className="max-w-[820px] mx-auto space-y-2">
          {/* Attachment Previews */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-xs"
                >
                  {att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 rounded object-cover"
                    />
                  ) : (
                    <FileIcon className={`${ICON_SIZES.xs} text-slate-400`} />
                  )}
                  <span className="max-w-[140px] truncate font-mono text-[11px]">{att.name}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAttachment(att.id)}
                    className="p-0.5 text-slate-400 hover:text-red-500 cursor-pointer"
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

          {/* Composer Card */}
          <div className="rounded-2xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] shadow-sm focus-within:border-teal-500/60 transition-colors">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (sendOnEnter && e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void executePrompt(input, attachments);
                }
              }}
              rows={1}
              placeholder={
                aiMode === 'offline'
                  ? 'Offline AI mode — describe code or Android app (zero cloud calls)…'
                  : 'Message Nice App Factory…'
              }
              className="w-full px-4 pt-3.5 pb-2 bg-transparent text-[14.5px] text-slate-900 dark:text-[#eceef2] placeholder:text-slate-400 dark:placeholder:text-[#6b7280] focus:outline-none resize-none max-h-[180px]"
            />

            {/* Bottom Controls Row */}
            <div className="px-2.5 pb-2.5 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1 flex-wrap">
                {/* Attach */}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={UI_TOKENS.iconBtn}
                  title="Attach file, document, or image"
                  aria-label="Attach file"
                >
                  <AttachIcon className={ICON_SIZES.sm} />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleAttachFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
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

                {/* Tools Menu */}
                <div ref={toolsRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowToolsMenu((v) => !v);
                      setShowModeMenu(false);
                      setShowModelMenu(false);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      showToolsMenu
                        ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                        : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-100 dark:hover:bg-[#232833]'
                    }`}
                  >
                    <ToolsIcon className={ICON_SIZES.xs} />
                    <span>Tools</span>
                  </button>
                  {showToolsMenu && (
                    <div className="absolute bottom-full left-0 mb-2 w-72 sm:w-80 max-h-80 overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#1e222b] shadow-xl p-1.5 z-40">
                      {FACTORY_TOOLS.map((tool) => {
                        const TIcon = ACTION_ICONS[tool.icon];
                        return (
                          <button
                            key={tool.id}
                            type="button"
                            disabled={!tool.available}
                            onClick={() => handleToolSelect(tool)}
                            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 dark:hover:bg-[#2a2f3b] flex items-start gap-2.5 disabled:opacity-45 cursor-pointer"
                          >
                            <TIcon className={`${ICON_SIZES.sm} text-teal-600 dark:text-teal-400 shrink-0 mt-0.5`} />
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-slate-900 dark:text-[#eceef2]">
                                {tool.label}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-[#848d9e] truncate">
                                {tool.description}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Mode Selector */}
                <div ref={modeRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowModeMenu((v) => !v);
                      setShowToolsMenu(false);
                      setShowModelMenu(false);
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      aiMode === 'offline'
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-100 dark:hover:bg-[#232833]'
                    }`}
                  >
                    <span>{activeModeObj.label}</span>
                    <ChevronDownIcon className="w-3 h-3" />
                  </button>
                  {showModeMenu && (
                    <div className="absolute bottom-full left-0 mb-2 w-64 rounded-2xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#1e222b] shadow-xl p-1.5 z-40">
                      {AI_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setAiMode(opt.id);
                            onChangeMode(opt.id);
                            setShowModeMenu(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-left cursor-pointer ${
                            aiMode === opt.id
                              ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                              : 'hover:bg-slate-100 dark:hover:bg-[#2a2f3b] text-slate-800 dark:text-[#eceef2]'
                          }`}
                        >
                          <div className="text-xs font-medium">{opt.label}</div>
                          <div className="text-[11px] text-slate-500 dark:text-[#848d9e]">
                            {opt.description}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Model Selector */}
                <div ref={modelRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      void discoverModels();
                      setShowModelMenu((v) => !v);
                      setShowToolsMenu(false);
                      setShowModeMenu(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-[#9ca3af] hover:bg-slate-100 dark:hover:bg-[#232833] cursor-pointer max-w-[140px]"
                  >
                    <span className="truncate">{activeModelObj.label}</span>
                    <ChevronDownIcon className="w-3 h-3 shrink-0" />
                  </button>
                  {showModelMenu && (
                    <div className="absolute bottom-full left-0 mb-2 w-72 rounded-2xl border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#1e222b] shadow-xl p-1.5 z-40">
                      <div className="px-2.5 py-1 text-[11px] text-slate-500 dark:text-[#848d9e]">
                        Available models (live checked)
                      </div>
                      {models.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          disabled={!m.available}
                          onClick={() => {
                            onChangeModel(m.id);
                            setShowModelMenu(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-lg text-left cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                            selectedModelId === m.id
                              ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                              : 'hover:bg-slate-100 dark:hover:bg-[#2a2f3b] text-slate-800 dark:text-[#eceef2]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-medium">
                            <span className="truncate">{m.label}</span>
                            <span className={`text-[10.5px] font-mono ${m.available ? UI_TOKENS.stateSuccess : UI_TOKENS.stateWarning}`}>
                              {m.available ? 'Ready' : 'Offline'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#848d9e] truncate">
                            {m.provider} · {m.statusDetail}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Language toggle when in APK mode */}
                {aiMode === 'apk' && (
                  <button
                    type="button"
                    onClick={() => setLanguage((l) => (l === 'kotlin' ? 'java' : 'kotlin'))}
                    className="px-2 py-1 text-[11px] font-mono rounded-md border border-slate-200 dark:border-[#2a2f3b] text-slate-600 dark:text-[#b4bac6] cursor-pointer"
                    title="Switch generated Android language"
                  >
                    {language === 'kotlin' ? 'Kotlin' : 'Java'}
                  </button>
                )}
              </div>

              {/* Send or Stop */}
              {sending ? (
                <button
                  type="button"
                  onClick={stopGeneration}
                  className="h-9 w-9 inline-flex items-center justify-center rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-85 transition-opacity cursor-pointer shrink-0"
                  aria-label="Stop generation"
                  title="Stop generation"
                >
                  <StopIcon className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!input.trim() && attachments.length === 0}
                  onClick={() => void executePrompt(input, attachments)}
                  className="h-9 w-9 inline-flex items-center justify-center rounded-full bg-teal-600 text-white hover:bg-teal-700 dark:hover:bg-teal-500 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                  aria-label="Send message"
                  title="Send message"
                >
                  <SendIcon className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
          <p className="text-[11px] text-center text-slate-400 dark:text-[#6b7280]">
            {aiMode === 'offline'
              ? 'Offline mode active — requests stay strictly local and never use cloud AI.'
              : 'Enter to send · Shift+Enter for new line · Nice App Factory'}
          </p>
        </div>
      </div>

      {/* Unified File Viewer Modal */}
      {viewerFile && (
        <UniversalFileViewer
          asModal
          filePath={viewerFile.path}
          locationLabel={activeProject ? `${activeProject.name} / ${viewerFile.path}` : viewerFile.path}
          content={viewerFile.content}
          readOnly={viewerFile.readOnly}
          onChange={
            viewerFile.readOnly
              ? undefined
              : (next) => setViewerFile((prev) => (prev ? { ...prev, content: next } : null))
          }
          onSave={
            viewerFile.readOnly || !activeProject
              ? undefined
              : () => {
                  handleSaveCodeToProject(viewerFile.content, viewerFile.path);
                  setViewerFile(null);
                }
          }
          onClose={() => setViewerFile(null)}
          onCopyNotify={onNotify}
        />
      )}

      {/* Unified File Open Dialog */}
      <FileOpenDialog
        open={openFileDialog}
        projectFiles={projectFiles}
        onSelect={(entry) => setViewerFile(entry)}
        onClose={() => setOpenFileDialog(false)}
      />
    </div>
  );
};
