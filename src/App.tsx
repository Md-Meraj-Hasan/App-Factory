import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { AndroidProject, ModuleId } from './types/factory';
import { exportAndroidProjectZip } from './services/androidGenerator';
import { getApiJson, getApiUrl, isNativeApk } from './services/aiClient';
import { runLaunchTempCleanup } from './services/tempAttachmentService';
import {
  AppSettings,
  CHAT_ACTIVE_ID_KEY,
  ChatConversation,
  createConversation,
  groupConversationsByDate,
  loadAppSettings,
  loadConversations,
  saveAppSettings,
  saveConversations,
  searchConversations,
} from './services/chatStore';
import { FactoryToolDefinition } from './data/toolsCatalog';
import { ICON_SIZES, resolveTheme, ThemePreference, UI_TOKENS } from './ui/designTokens';
import { ACTION_ICONS, ActionIconName } from './ui/iconRegistry';
import { ChatWorkspaceView } from './components/chat/ChatWorkspaceView';
import { ToolsDirectoryView } from './components/chat/ToolsDirectoryView';
import { GitHubIntegrationView } from './components/chat/GitHubIntegrationView';
import { UnifiedContextMenu } from './components/universal';
import { AgentView } from './components/factory/AgentView';
import { ProgrammingWorkspaceView } from './components/factory/ProgrammingWorkspaceView';
import { ArchitectView } from './components/factory/ArchitectView';
import { ChangesRebuildView } from './components/factory/ChangesRebuildView';
import { DesignerView } from './components/factory/DesignerView';
import { CodeStudioView } from './components/factory/CodeStudioView';
import { DatabaseView } from './components/factory/DatabaseView';
import { LogicPluginsView } from './components/factory/LogicPluginsView';
import { BuildEngineView } from './components/factory/BuildEngineView';
import { RepairView } from './components/factory/RepairView';
import { ToolboxView } from './components/factory/ToolboxView';
import { ProEngineView } from './components/factory/ProEngineView';
import { ProjectsManagerView, SecurityView } from './components/factory/SecurityProjectsView';
import { SettingsView } from './components/factory/SettingsView';

const STORAGE_KEY_PROJECTS = 'nice_app_factory_agent_projects_v2';
const STORAGE_KEY_ACTIVE = 'nice_app_factory_agent_active_v2';

type ShellView = ModuleId | 'chat' | 'all-tools' | 'github-hub';

const APK_SUBTABS: Array<{ id: ModuleId; label: string }> = [
  { id: 'agent', label: 'Generator' },
  { id: 'architect', label: 'App Spec' },
  { id: 'designer', label: 'UI Designer' },
  { id: 'code', label: 'Code Studio' },
  { id: 'database', label: 'Database' },
  { id: 'logic', label: 'Logic & Plugins' },
  { id: 'changes', label: 'Changes' },
  { id: 'build', label: 'Build Config' },
  { id: 'security', label: 'Security' },
  { id: 'tools', label: 'Diagnostics' },
  { id: 'engine', label: 'Pro Engine' },
];

const APK_MODULE_IDS = new Set<string>(APK_SUBTABS.map((t) => t.id));

function loadInitialProjects(): AndroidProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROJECTS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((p: AndroidProject) => ({
          ...p,
          revisions: Array.isArray(p.revisions) ? p.revisions : [],
        }));
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

function loadInitialConversations(): ChatConversation[] {
  const existing = loadConversations();
  if (existing.length > 0) return existing;
  return [createConversation(null, 'New chat')];
}

export default function App() {
  const [projects, setProjects] = useState<AndroidProject[]>(loadInitialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_ACTIVE) || '';
    } catch {
      return '';
    }
  });
  const [conversations, setConversations] = useState<ChatConversation[]>(loadInitialConversations);
  const [activeChatId, setActiveChatId] = useState<string>(() => {
    try {
      return localStorage.getItem(CHAT_ACTIVE_ID_KEY) || '';
    } catch {
      return '';
    }
  });
  const [activeView, setActiveView] = useState<ShellView>('chat');
  const [settings, setSettings] = useState<AppSettings>(loadAppSettings);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [showArchivedChats, setShowArchivedChats] = useState(false);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [confirmDeleteChatId, setConfirmDeleteChatId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [githubUser, setGithubUser] = useState<string | null>(null);
  const [connectingGithub, setConnectingGithub] = useState(false);

  const oauthPopupRef = useRef<Window | null>(null);
  const oauthPollRef = useRef<number | null>(null);
  const nativeOAuthTicketRef = useRef<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects.find((p) => !p.archived) || null,
    [projects, activeProjectId]
  );

  const activeConversation = useMemo(() => {
    const found = conversations.find((c) => c.id === activeChatId);
    return found || conversations[0] || createConversation(activeProject?.id || null);
  }, [conversations, activeChatId, activeProject?.id]);

  const conversationCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of conversations) {
      if (c.projectId) map[c.projectId] = (map[c.projectId] || 0) + 1;
    }
    return map;
  }, [conversations]);

  const notify = (msg: string) => {
    if (!settings.notificationsEnabled) return;
    setToast(msg);
  };

  // Persist settings, projects, conversations, active IDs
  useEffect(() => {
    saveAppSettings(settings);
    const root = document.documentElement;
    const applyTheme = () => {
      const resolved = resolveTheme(settings.theme);
      root.classList.toggle('dark', resolved === 'dark');
    };
    applyTheme();
    root.classList.toggle('compact-mode', settings.compactMode);

    if (settings.theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyTheme);
      return () => mq.removeEventListener('change', applyTheme);
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(projects));
    } catch {
      // Ignore
    }
  }, [projects]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ACTIVE, activeProjectId);
    } catch {
      // Ignore
    }
  }, [activeProjectId]);

  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_ACTIVE_ID_KEY, activeConversation.id);
    } catch {
      // Ignore
    }
  }, [activeConversation.id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(t);
  }, [toast]);

  const stopOAuthPoll = () => {
    if (oauthPollRef.current !== null) {
      window.clearInterval(oauthPollRef.current);
      oauthPollRef.current = null;
    }
  };

  const checkGithubStatus = React.useCallback(async () => {
    const res = await getApiJson<{ connected: boolean; user: { login: string } | null }>('/api/auth/status');
    if (res.ok) {
      setGithubUser(res.data.connected && res.data.user ? res.data.user.login : null);
    }
  }, []);

  useEffect(() => {
    void checkGithubStatus();
    if (settings.autoCleanupTempFiles) void runLaunchTempCleanup();
  }, [checkGithubStatus, settings.autoCleanupTempFiles]);

  // Native APK OAuth deep-link handler
  useEffect(() => {
    if (!isNativeApk()) return;
    let active = true;
    const handleNativeOAuthUrl = async (rawUrl?: string) => {
      if (!rawUrl) return;
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        return;
      }
      if (url.protocol !== 'com.niceappfactory.studio:' || url.hostname !== 'oauth' || url.pathname !== '/callback') return;
      const oauthError = url.searchParams.get('error');
      if (oauthError) {
        setConnectingGithub(false);
        setToast(oauthError);
        return;
      }
      const ticket = url.searchParams.get('ticket');
      if (!ticket || nativeOAuthTicketRef.current === ticket) return;
      nativeOAuthTicketRef.current = ticket;
      setConnectingGithub(true);
      try {
        await Browser.close().catch(() => undefined);
        const response = await fetch(getApiUrl('/api/auth/native-exchange'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticket }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || `GitHub sign-in failed (${response.status}).`);
        if (!active) return;
        setGithubUser(payload?.user?.login || null);
        setToast('GitHub connected successfully.');
      } catch (err) {
        nativeOAuthTicketRef.current = null;
        if (active) setToast(err instanceof Error ? err.message : 'GitHub connection failed.');
      } finally {
        if (active) setConnectingGithub(false);
      }
    };
    let listener: { remove: () => Promise<void> } | undefined;
    void CapacitorApp.addListener('appUrlOpen', (event) => {
      void handleNativeOAuthUrl(event.url);
    }).then((reg) => {
      listener = reg;
    });
    void CapacitorApp.getLaunchUrl()
      .then((launch) => {
        if (active && launch?.url) void handleNativeOAuthUrl(launch.url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      void listener?.remove();
    };
  }, []);

  useEffect(() => {
    const onMsg = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!oauthPopupRef.current || event.source !== oauthPopupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopOAuthPoll();
        oauthPopupRef.current = null;
        setConnectingGithub(false);
        setToast('GitHub connected.');
        void checkGithubStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopOAuthPoll();
        oauthPopupRef.current = null;
        setConnectingGithub(false);
        setToast(event.data?.error || 'GitHub connection failed.');
      }
    };
    window.addEventListener('message', onMsg);
    return () => {
      window.removeEventListener('message', onMsg);
      stopOAuthPoll();
    };
  }, [checkGithubStatus]);

  const handleConnectGithub = async () => {
    if (githubUser) {
      setActiveView('github-hub');
      return;
    }
    setConnectingGithub(true);
    const nativeClient = isNativeApk();
    const res = await getApiJson<{ url: string }>(nativeClient ? '/api/auth/url?platform=native' : '/api/auth/url');
    if (!res.ok) {
      setConnectingGithub(false);
      setActiveView('settings');
      setToast(res.fallbackToLocal ? 'Open Settings to configure your Cloud Build Server URL.' : res.error);
      return;
    }
    if (nativeClient) {
      try {
        await Browser.open({ url: res.data.url, presentationStyle: 'fullscreen' });
      } catch (err) {
        setConnectingGithub(false);
        setToast(err instanceof Error ? err.message : 'Could not open browser for GitHub sign-in.');
      }
      return;
    }
    const popup = window.open(res.data.url, 'github_oauth_popup', 'width=600,height=700');
    if (!popup) {
      setConnectingGithub(false);
      setToast('Popup blocked. Please allow popups to connect GitHub.');
      return;
    }
    oauthPopupRef.current = popup;
    stopOAuthPoll();
    oauthPollRef.current = window.setInterval(() => {
      if (!popup.closed) return;
      stopOAuthPoll();
      oauthPopupRef.current = null;
      setConnectingGithub(false);
      void checkGithubStatus();
    }, 500);
  };

  // Conversation actions
  const handleNewChat = () => {
    const fresh = createConversation(activeProject?.id || null, 'New chat');
    setConversations((prev) => [fresh, ...prev]);
    setActiveChatId(fresh.id);
    setActiveView('chat');
    setSidebarOpenMobile(false);
  };

  const handleUpdateConversation = (updated: ChatConversation) => {
    setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleDeleteConversation = (id: string) => {
    setConversations((prev) => {
      const rest = prev.filter((c) => c.id !== id);
      if (rest.length === 0) {
        const fresh = createConversation(activeProject?.id || null, 'New chat');
        setActiveChatId(fresh.id);
        return [fresh];
      }
      if (activeChatId === id) setActiveChatId(rest[0].id);
      return rest;
    });
    setConfirmDeleteChatId(null);
    notify('Conversation deleted.');
  };

  const handleClearAllChats = () => {
    const fresh = createConversation(activeProject?.id || null, 'New chat');
    setConversations([fresh]);
    setActiveChatId(fresh.id);
    notify('Cleared all chat history.');
  };

  // Project actions
  const handleUpdateProject = (updated: AndroidProject) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const handleCreateProjectFromAgent = (created: AndroidProject) => {
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
  };

  const handleCreateBlankProject = (name: string) => {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'customapp';
    const created: AndroidProject = {
      id: `proj-${Date.now()}`,
      name,
      packageName: `com.nicefactory.${slug}`,
      summary: `Standalone native Android workspace for ${name}.`,
      description: `Standalone native Android workspace for ${name}.`,
      language: 'kotlin',
      minSdk: 24,
      targetSdk: 35,
      primaryColor: '#0D9488',
      planApproved: true,
      features: [`Native Android UI for ${name}`],
      architectureNotes: ['Created blank from scratch'],
      plugins: [],
      screens: [
        {
          id: `scr-${Date.now()}`,
          name: 'Main Screen',
          layoutName: 'activity_main',
          description: `Primary screen for ${name}.`,
          components: [
            { id: `c1-${Date.now()}`, type: 'toolbar', viewId: 'topAppBar', label: name, widthMode: 'match_parent', marginTopDp: 0 },
            { id: `c2-${Date.now()}`, type: 'text', viewId: 'welcomeText', label: `Welcome to ${name}`, widthMode: 'match_parent', marginTopDp: 16 },
          ],
        },
      ],
      tables: [],
      workflows: [],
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
      fileOverrides: {},
      snapshots: [],
      revisions: [],
      updatedAt: new Date().toISOString(),
    };
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    setActiveView('designer');
    notify(`Created project: ${name}`);
  };

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => {
      const rest = prev.filter((p) => p.id !== id);
      if (activeProjectId === id) setActiveProjectId(rest[0]?.id || '');
      return rest;
    });
    notify('Removed project workspace.');
  };

  const handleExportAndroidZip = async (proj: AndroidProject | null = activeProject) => {
    if (!proj) {
      notify('Create a project first before exporting.');
      setActiveView('agent');
      return;
    }
    try {
      const fileName = await exportAndroidProjectZip(proj);
      notify(`Exported ${fileName}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to export ZIP.');
    }
  };

  const handleDownloadRepoZip = () => {
    const link = document.createElement('a');
    link.href = '/api/repo-zip';
    link.download = 'Nice-App-Factory-GitHub-Repo.zip';
    document.body.appendChild(link);
    link.click();
    link.remove();
    notify('Downloading Nice-App-Factory-GitHub-Repo.zip…');
  };

  const handleLaunchTool = (tool: FactoryToolDefinition) => {
    if (tool.action === 'github-panel') {
      setActiveView('github-hub');
      return;
    }
    if (tool.action === 'navigate' && tool.targetModule) {
      setActiveView(tool.targetModule);
      return;
    }
    if (tool.chatMode) {
      setSettings((s) => ({ ...s, defaultAiMode: tool.chatMode! }));
    }
    setActiveView('chat');
  };

  const cycleTheme = () => {
    const order: ThemePreference[] = ['light', 'dark', 'system'];
    const next = order[(order.indexOf(settings.theme) + 1) % order.length];
    setSettings((s) => ({ ...s, theme: next }));
    notify(`Theme: ${next}`);
  };

  const filteredChats = useMemo(
    () => searchConversations(conversations, chatSearch, showArchivedChats),
    [conversations, chatSearch, showArchivedChats]
  );

  const groupedChats = useMemo(
    () => groupConversationsByDate(filteredChats),
    [filteredChats]
  );

  const archivedChats = useMemo(
    () => conversations.filter((c) => c.archived),
    [conversations]
  );

  const navItems: Array<{ id: ShellView; label: string; icon: ActionIconName; matchActive?: (v: ShellView) => boolean }> = [
    { id: 'projects', label: 'Projects', icon: 'projects' },
    { id: 'all-tools', label: 'AI Tools', icon: 'tools' },
    { id: 'workspace', label: 'Programming Workspace', icon: 'codeFile' },
    {
      id: 'agent',
      label: 'APK Generator',
      icon: 'android',
      matchActive: (v) => APK_MODULE_IDS.has(v),
    },
    { id: 'repair', label: 'Build & Repair', icon: 'repair' },
    { id: 'github-hub', label: 'GitHub Integration', icon: 'github' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
  ];

  const pageTitle = (() => {
    if (activeView === 'chat') return activeConversation.title || 'New chat';
    if (activeView === 'all-tools') return 'AI Tools';
    if (activeView === 'github-hub') return 'GitHub Integration';
    if (activeView === 'workspace') return 'Programming Workspace';
    if (activeView === 'repair') return 'Build & Repair';
    if (activeView === 'projects') return 'Projects';
    if (activeView === 'settings') return 'Settings';
    const sub = APK_SUBTABS.find((t) => t.id === activeView);
    return sub ? `APK Generator · ${sub.label}` : 'Nice App Factory';
  })();

  const renderNeedsProject = () => (
    <div className={`max-w-lg mx-auto mt-10 p-7 rounded-2xl text-center space-y-4 ${UI_TOKENS.surface}`}>
      <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">
        No active project selected
      </h2>
      <p className="text-xs text-slate-500 dark:text-[#848d9e]">
        Create a blank Android project or ask the AI Agent to generate one first.
      </p>
      <div className="flex items-center justify-center gap-2">
        <button type="button" onClick={() => setActiveView('agent')} className={UI_TOKENS.btnPrimary}>
          Open APK Generator
        </button>
        <button type="button" onClick={() => setActiveView('projects')} className={UI_TOKENS.btnSecondary}>
          View Projects
        </button>
      </div>
    </div>
  );

  const MenuIcon = ACTION_ICONS.menu;
  const CloseIcon = ACTION_ICONS.close;
  const NewChatIcon = ACTION_ICONS.newChat;
  const SearchIcon = ACTION_ICONS.search;
  const ZipIcon = ACTION_ICONS.zip;
  const DownloadIcon = ACTION_ICONS.download;
  const ThemeIcon =
    settings.theme === 'light'
      ? ACTION_ICONS.themeLight
      : settings.theme === 'dark'
        ? ACTION_ICONS.themeDark
        : ACTION_ICONS.themeSystem;
  const SuccessIcon = ACTION_ICONS.success;

  const isApkArea = APK_MODULE_IDS.has(activeView);

  return (
    <div className={`min-h-[100dvh] flex ${UI_TOKENS.canvas}`}>
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpenMobile && (
        <div
          onClick={() => setSidebarOpenMobile(false)}
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] lg:hidden"
        />
      )}

      {/* ChatGPT-Style Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-[100dvh] shrink-0 flex flex-col transition-transform duration-200 ${UI_TOKENS.sidebar} ${
          sidebarCollapsed ? 'lg:hidden' : 'w-[272px]'
        } ${
          sidebarOpenMobile ? 'translate-x-0 w-[280px]' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Sidebar Header */}
        <div className="h-14 px-3.5 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveView('chat');
              setSidebarOpenMobile(false);
            }}
            className="text-sm font-semibold tracking-tight text-slate-900 dark:text-[#eceef2] whitespace-nowrap truncate cursor-pointer pl-1"
          >
            Nice App Factory
          </button>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={handleNewChat}
              title="New chat"
              aria-label="New chat"
              className={UI_TOKENS.iconBtn}
            >
              <NewChatIcon className={ICON_SIZES.sm} />
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className={`${UI_TOKENS.iconBtn} hidden lg:inline-flex`}
            >
              <MenuIcon className={ICON_SIZES.sm} />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpenMobile(false)}
              aria-label="Close sidebar"
              className={`${UI_TOKENS.iconBtn} lg:hidden`}
            >
              <CloseIcon className={ICON_SIZES.sm} />
            </button>
          </div>
        </div>

        {/* New Chat + Search Chats */}
        <div className="px-3 pb-2 space-y-2 shrink-0">
          <button
            type="button"
            onClick={handleNewChat}
            className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-900 dark:text-[#eceef2] hover:bg-slate-100 dark:hover:bg-[#232833] cursor-pointer`}
          >
            <NewChatIcon className={ICON_SIZES.xs} />
            <span>New chat</span>
          </button>
          <div className="relative">
            <SearchIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search chats…"
              className={`w-full pl-8 pr-2.5 py-1.5 text-xs ${UI_TOKENS.input}`}
            />
          </div>
        </div>

        {/* Main Navigation + Grouped Chat History */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-4">
          <nav className="space-y-0.5" aria-label="Main navigation">
            {navItems.map((item) => {
              const Icon = ACTION_ICONS[item.icon];
              const isActive = item.matchActive ? item.matchActive(activeView) : activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveView(item.id);
                    setSidebarOpenMobile(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-slate-200/90 dark:bg-[#20242d] text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-200/50 dark:hover:bg-[#1a1d25] hover:text-slate-900 dark:hover:text-[#eceef2]'
                  }`}
                >
                  <Icon className={`${ICON_SIZES.sm} shrink-0`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Chat History */}
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-[#20242e]">
            <div className="px-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-[#848d9e]">
              <span className="font-medium">
                {showArchivedChats ? `Archived (${archivedChats.length})` : 'Chat history'}
              </span>
              {archivedChats.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowArchivedChats((v) => !v)}
                  className="hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer"
                >
                  {showArchivedChats ? 'Active' : 'Archived'}
                </button>
              )}
            </div>

            {showArchivedChats ? (
              <div className="space-y-0.5">
                {archivedChats.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-[#1a1d25] text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveChatId(c.id);
                        setActiveView('chat');
                        setSidebarOpenMobile(false);
                      }}
                      className="flex-1 text-left truncate text-slate-700 dark:text-[#b4bac6] cursor-pointer"
                    >
                      {c.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateConversation({ ...c, archived: false })}
                      className="text-[10.5px] text-teal-600 dark:text-teal-400 cursor-pointer"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              groupedChats.map(({ group, items }) => (
                <div key={group} className="space-y-0.5">
                  <div className="px-2.5 text-[11px] text-slate-400 dark:text-[#6b7280]">
                    {group}
                  </div>
                  {items.map((c) => {
                    const selected = activeView === 'chat' && activeConversation.id === c.id;
                    return (
                      <div key={c.id} className="space-y-1">
                        {renamingChatId === c.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (renameText.trim()) {
                                handleUpdateConversation({ ...c, title: renameText.trim() });
                              }
                              setRenamingChatId(null);
                            }}
                            className="px-2 flex gap-1"
                          >
                            <input
                              type="text"
                              value={renameText}
                              onChange={(e) => setRenameText(e.target.value)}
                              className={`flex-1 px-2 py-1 text-xs ${UI_TOKENS.input}`}
                              autoFocus
                            />
                            <button type="submit" className="text-[11px] px-2 text-teal-600 cursor-pointer">
                              Save
                            </button>
                          </form>
                        ) : (
                          <div
                            className={`group flex items-center gap-1 px-2 py-1.5 rounded-lg transition-colors ${
                              selected
                                ? 'bg-slate-200/90 dark:bg-[#20242d] text-slate-900 dark:text-white'
                                : 'text-slate-700 dark:text-[#b4bac6] hover:bg-slate-200/50 dark:hover:bg-[#1a1d25]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setActiveChatId(c.id);
                                if (c.projectId && projects.some((p) => p.id === c.projectId)) {
                                  setActiveProjectId(c.projectId);
                                }
                                setActiveView('chat');
                                setSidebarOpenMobile(false);
                              }}
                              className="flex-1 text-left text-[12.5px] truncate cursor-pointer"
                            >
                              {c.title}
                            </button>
                            <UnifiedContextMenu
                              triggerLabel={`Actions for ${c.title}`}
                              items={[
                                {
                                  id: 'rename',
                                  label: 'Rename',
                                  icon: 'rename',
                                  onClick: () => {
                                    setRenamingChatId(c.id);
                                    setRenameText(c.title);
                                  },
                                },
                                {
                                  id: 'pin',
                                  label: c.pinned ? 'Unpin' : 'Pin',
                                  icon: 'pin',
                                  onClick: () => handleUpdateConversation({ ...c, pinned: !c.pinned }),
                                },
                                {
                                  id: 'archive',
                                  label: 'Archive',
                                  icon: 'archive',
                                  onClick: () => handleUpdateConversation({ ...c, archived: true }),
                                },
                                {
                                  id: 'delete',
                                  label: 'Delete',
                                  icon: 'delete',
                                  danger: true,
                                  dividerBefore: true,
                                  onClick: () => setConfirmDeleteChatId(c.id),
                                },
                              ]}
                            />
                          </div>
                        )}
                        {confirmDeleteChatId === c.id && (
                          <div className="mx-2 px-2.5 py-2 rounded-lg bg-red-500/10 border border-red-500/25 flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-red-700 dark:text-red-300">Delete chat?</span>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteChatId(null)}
                                className="text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteConversation(c.id)}
                                className="font-semibold text-red-600 dark:text-red-400 cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Sidebar Footer */}
        <div className="p-3 border-t border-slate-200 dark:border-[#20242e] space-y-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadRepoZip}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] cursor-pointer"
          >
            <ZipIcon className={ICON_SIZES.xs} />
            <span>Download Repo ZIP</span>
          </button>
          <div className="text-[11px] text-slate-500 dark:text-[#848d9e] px-1 truncate text-center">
            {activeProject ? `Project: ${activeProject.name}` : 'No active project'}
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Minimal Top Bar */}
        <header className={`sticky top-0 z-20 h-14 px-3 sm:px-5 flex items-center justify-between gap-3 ${UI_TOKENS.header}`}>
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth >= 1024) setSidebarCollapsed((v) => !v);
                else setSidebarOpenMobile(true);
              }}
              className={UI_TOKENS.iconBtn}
              aria-label="Toggle sidebar"
            >
              <MenuIcon className={ICON_SIZES.sm} />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-slate-900 dark:text-[#eceef2] truncate">
                {pageTitle}
              </span>
              {activeProject && activeView === 'chat' && (
                <>
                  <span aria-hidden="true" className="text-slate-400 hidden sm:inline">·</span>
                  <span className="hidden sm:inline text-xs text-slate-500 dark:text-[#848d9e] truncate max-w-[160px]">
                    {activeProject.name}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleNewChat}
              className={UI_TOKENS.iconBtn}
              title="New chat"
              aria-label="New chat"
            >
              <NewChatIcon className={ICON_SIZES.sm} />
            </button>
            <button
              type="button"
              onClick={cycleTheme}
              className={UI_TOKENS.iconBtn}
              title={`Theme: ${settings.theme} (click to switch)`}
              aria-label="Switch theme"
            >
              <ThemeIcon className={ICON_SIZES.sm} />
            </button>
            {isApkArea && activeProject ? (
              <button
                type="button"
                onClick={() => void handleExportAndroidZip(activeProject)}
                className={UI_TOKENS.btnPrimary}
              >
                <DownloadIcon className={ICON_SIZES.xs} />
                <span className="hidden sm:inline">Export ZIP</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleConnectGithub()}
                disabled={connectingGithub}
                className={UI_TOKENS.btnSecondary}
              >
                <span className="truncate max-w-[110px]">
                  {githubUser ? `@${githubUser}` : 'GitHub'}
                </span>
              </button>
            )}
          </div>
        </header>

        {/* APK Generator Sub-navigation (keeps all existing specialized modules intact) */}
        {isApkArea && (
          <div className="px-3 sm:px-5 py-2 border-b border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#14171d] flex items-center gap-1 overflow-x-auto">
            {APK_SUBTABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeView === tab.id
                    ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                    : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-100 dark:hover:bg-[#232833]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Active Viewport */}
        {activeView === 'chat' ? (
          <ChatWorkspaceView
            conversation={activeConversation}
            activeProject={activeProject}
            defaultAiMode={settings.defaultAiMode}
            selectedModelId={settings.selectedModelId}
            sendOnEnter={settings.sendOnEnter}
            onChangeMode={(m) => setSettings((s) => ({ ...s, defaultAiMode: m }))}
            onChangeModel={(id) => setSettings((s) => ({ ...s, selectedModelId: id }))}
            onUpdateConversation={handleUpdateConversation}
            onCreateProjectFromAgent={handleCreateProjectFromAgent}
            onUpdateProject={handleUpdateProject}
            onNavigate={(m) => setActiveView(m)}
            onLaunchTool={handleLaunchTool}
            onNotify={notify}
          />
        ) : (
          <main className="flex-1 p-3.5 sm:p-6 max-w-[1400px] w-full mx-auto">
            {activeView === 'all-tools' && (
              <ToolsDirectoryView
                hasActiveProject={Boolean(activeProject)}
                onLaunchTool={handleLaunchTool}
              />
            )}
            {activeView === 'github-hub' && (
              <GitHubIntegrationView
                activeRepo={activeProject?.githubRepo}
                onConnectGithub={() => void handleConnectGithub()}
                onNotify={notify}
              />
            )}
            {activeView === 'agent' && (
              <AgentView
                activeProject={activeProject}
                onCreateProjectFromAgent={handleCreateProjectFromAgent}
                onUpdateProjectFromAgent={handleUpdateProject}
                onNavigate={(m) => setActiveView(m)}
                onExportAndroidZip={handleExportAndroidZip}
                onNotify={notify}
              />
            )}
            {activeView === 'workspace' && <ProgrammingWorkspaceView onNotify={notify} />}
            {activeView === 'architect' &&
              (activeProject ? (
                <ArchitectView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNavigate={(m) => setActiveView(m)}
                  onExportAndroidZip={() => handleExportAndroidZip(activeProject)}
                  onDownloadRepoZip={handleDownloadRepoZip}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'changes' &&
              (activeProject ? (
                <ChangesRebuildView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onExportAndroidZip={() => handleExportAndroidZip(activeProject)}
                  onDownloadRepoZip={handleDownloadRepoZip}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'designer' &&
              (activeProject ? (
                <DesignerView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'code' &&
              (activeProject ? (
                <CodeStudioView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'database' &&
              (activeProject ? (
                <DatabaseView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'logic' &&
              (activeProject ? (
                <LogicPluginsView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'build' &&
              (activeProject ? (
                <BuildEngineView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onExportAndroidZip={() => handleExportAndroidZip(activeProject)}
                  onDownloadRepoZip={handleDownloadRepoZip}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'repair' &&
              (activeProject ? (
                <RepairView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'tools' &&
              (activeProject ? (
                <ToolboxView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNavigate={(m) => setActiveView(m)}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'engine' &&
              (activeProject ? (
                <ProEngineView
                  project={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onNavigate={(m) => setActiveView(m)}
                  onNotify={notify}
                />
              ) : (
                renderNeedsProject()
              ))}
            {activeView === 'security' &&
              (activeProject ? <SecurityView project={activeProject} /> : renderNeedsProject())}
            {activeView === 'projects' && (
              <ProjectsManagerView
                projects={projects}
                activeProjectId={activeProject?.id || ''}
                conversationCounts={conversationCounts}
                onSelectProject={(id) => {
                  setActiveProjectId(id);
                  setActiveView('chat');
                }}
                onCreateProject={handleCreateBlankProject}
                onUpdateProject={handleUpdateProject}
                onDeleteProject={handleDeleteProject}
                onImportProjects={(imported) => {
                  setProjects(imported);
                  setActiveProjectId(imported[0]?.id || '');
                }}
                onNotify={notify}
              />
            )}
            {activeView === 'settings' && (
              <SettingsView
                settings={settings}
                onUpdateSettings={(patch) => setSettings((s) => ({ ...s, ...patch }))}
                onClearChats={handleClearAllChats}
                onNotify={notify}
              />
            )}
          </main>
        )}
      </div>

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-[#232833] border border-slate-700 text-white text-xs font-medium shadow-lg">
          <SuccessIcon className="w-4 h-4 text-teal-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
