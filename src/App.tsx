import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { ICON_SIZES, resolveTheme, ThemePreference, UI_TOKENS } from './ui/designTokens';
import { ACTION_ICONS, ActionIconName } from './ui/iconRegistry';
import { ChatWorkspaceView } from './components/chat/ChatWorkspaceView';
import { UnifiedContextMenu } from './components/universal';
import { AgentView } from './components/factory/AgentView';
import { ProgrammingWorkspaceView } from './components/factory/ProgrammingWorkspaceView';
import { ArchitectView } from './components/factory/ArchitectView';
import { ChangesRebuildView } from './components/factory/ChangesRebuildView';
import { DatabaseView } from './components/factory/DatabaseView';
import { LogicPluginsView } from './components/factory/LogicPluginsView';
import { BuildEngineView } from './components/factory/BuildEngineView';
import { ProEngineView } from './components/factory/ProEngineView';
import { ProjectsManagerView } from './components/factory/SecurityProjectsView';
import { SettingsView } from './components/factory/SettingsView';
import { DeveloperToolsView, DevToolId } from './components/factory/DeveloperToolsView';
import { FileManagerView } from './components/factory/FileManagerView';
import { GitHubBuildCenterView } from './components/factory/GitHubBuildCenterView';
import { AIProvidersView } from './components/factory/AIProvidersView';

const STORAGE_KEY_PROJECTS = 'nice_app_factory_agent_projects_v2';
const STORAGE_KEY_ACTIVE = 'nice_app_factory_agent_active_v2';

type TopSection =
  | 'chat'
  | 'builder'
  | 'workspace'
  | 'dev-tools'
  | 'file-manager'
  | 'github-center'
  | 'ai-providers'
  | 'settings';

type BuilderTab = 'agent' | 'projects' | 'architect' | 'database' | 'logic' | 'changes' | 'build' | 'engine';

const BUILDER_TABS: Array<{ id: BuilderTab; label: string }> = [
  { id: 'agent', label: 'Generator' },
  { id: 'projects', label: 'Projects' },
  { id: 'architect', label: 'App Spec' },
  { id: 'database', label: 'Database' },
  { id: 'logic', label: 'Logic & Plugins' },
  { id: 'changes', label: 'Changes' },
  { id: 'build', label: 'Build Config' },
  { id: 'engine', label: 'Pro Engine' },
];

const NAV_ITEMS: Array<{ id: TopSection; label: string; shortLabel: string; icon: ActionIconName }> = [
  { id: 'chat', label: 'AI Chat', shortLabel: 'Chat', icon: 'chat' },
  { id: 'builder', label: 'App Builder', shortLabel: 'Builder', icon: 'android' },
  { id: 'workspace', label: 'Programming Workspace', shortLabel: 'Code', icon: 'codeFile' },
  { id: 'dev-tools', label: 'Developer Tools', shortLabel: 'Tools', icon: 'tools' },
  { id: 'file-manager', label: 'File Manager', shortLabel: 'Files', icon: 'open' },
  { id: 'github-center', label: 'GitHub & Build Center', shortLabel: 'GitHub', icon: 'github' },
  { id: 'ai-providers', label: 'AI Providers', shortLabel: 'Providers', icon: 'server' },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: 'settings' },
];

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

  const [section, setSection] = useState<TopSection>('chat');
  const [builderTab, setBuilderTab] = useState<BuilderTab>('agent');
  const [activeDevTool, setActiveDevTool] = useState<DevToolId | null>(null);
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

  const notify = useCallback((msg: string) => {
    if (!settings.notificationsEnabled) return;
    setToast(msg);
  }, [settings.notificationsEnabled]);

  // Unified router so legacy ModuleId references from any component land in the exact new section
  const navigateToModule = useCallback((mod: ModuleId) => {
    setSidebarOpenMobile(false);
    switch (mod) {
      case 'workspace':
        setSection('workspace');
        return;
      case 'settings':
        setSection('settings');
        return;
      case 'designer':
        setSection('dev-tools');
        setActiveDevTool('ui-designer');
        return;
      case 'code':
        setSection('dev-tools');
        setActiveDevTool('code-generator');
        return;
      case 'repair':
        setSection('dev-tools');
        setActiveDevTool('code-fixer');
        return;
      case 'security':
        setSection('dev-tools');
        setActiveDevTool('manifest-analyzer');
        return;
      case 'tools':
        setSection('dev-tools');
        setActiveDevTool('apk-diagnostics');
        return;
      case 'agent':
      case 'projects':
      case 'architect':
      case 'database':
      case 'logic':
      case 'changes':
      case 'build':
      case 'engine':
        setSection('builder');
        setBuilderTab(mod);
        return;
    }
  }, []);

  const navigateToSection = (next: TopSection) => {
    setSection(next);
    if (next === 'dev-tools') setActiveDevTool(null);
    setSidebarOpenMobile(false);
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

  const checkGithubStatus = useCallback(async () => {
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
      navigateToSection('github-center');
      return;
    }
    setConnectingGithub(true);
    const nativeClient = isNativeApk();
    const res = await getApiJson<{ url: string }>(nativeClient ? '/api/auth/url?platform=native' : '/api/auth/url');
    if (!res.ok) {
      setConnectingGithub(false);
      navigateToSection('ai-providers');
      setToast(res.fallbackToLocal ? 'Configure your backend server URL in AI Providers.' : res.error);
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
    setSection('chat');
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
    setSection('dev-tools');
    setActiveDevTool('ui-designer');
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
      setSection('builder');
      setBuilderTab('agent');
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
      navigateToSection('github-center');
      return;
    }
    if (tool.action === 'navigate' && tool.targetModule) {
      navigateToModule(tool.targetModule);
      return;
    }
    if (tool.chatMode) {
      setSettings((s) => ({ ...s, defaultAiMode: tool.chatMode! }));
    }
    setSection('chat');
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

  const pageTitle = (() => {
    switch (section) {
      case 'chat':
        return activeConversation.title || 'AI Chat';
      case 'builder': {
        const sub = BUILDER_TABS.find((t) => t.id === builderTab);
        return sub ? `App Builder · ${sub.label}` : 'App Builder';
      }
      case 'workspace':
        return 'Programming Workspace';
      case 'dev-tools':
        return 'Developer Tools';
      case 'file-manager':
        return 'File Manager';
      case 'github-center':
        return 'GitHub & Build Center';
      case 'ai-providers':
        return 'AI Providers';
      case 'settings':
        return 'Settings';
    }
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
        <button type="button" onClick={() => setBuilderTab('agent')} className={UI_TOKENS.btnPrimary}>
          Open Generator
        </button>
        <button type="button" onClick={() => setBuilderTab('projects')} className={UI_TOKENS.btnSecondary}>
          View Projects
        </button>
      </div>
    </div>
  );

  const MenuIcon = ACTION_ICONS.menu;
  const CloseIcon = ACTION_ICONS.close;
  const NewChatIcon = ACTION_ICONS.newChat;
  const SearchIcon = ACTION_ICONS.search;
  const BackIcon = ACTION_ICONS.back;
  const DownloadIcon = ACTION_ICONS.download;
  const ThemeIcon =
    settings.theme === 'light'
      ? ACTION_ICONS.themeLight
      : settings.theme === 'dark'
        ? ACTION_ICONS.themeDark
        : ACTION_ICONS.themeSystem;
  const SuccessIcon = ACTION_ICONS.success;
  const mobileNavScrollRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const strip = mobileNavScrollRef.current;
    if (!strip) return;
    const activeBtn = strip.querySelector<HTMLElement>('[aria-current="page"]');
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [section]);

  return (
    <WorkspaceProvider onNotify={notify}>
      <div className={`h-[100dvh] flex overflow-x-hidden ${UI_TOKENS.canvas}`}>
        {/* Mobile Drawer Backdrop */}
        {sidebarOpenMobile && (
          <div
            onClick={() => setSidebarOpenMobile(false)}
            className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] lg:hidden"
          />
        )}

        {/* Responsive Collapsible Sidebar / Mobile Drawer */}
        <aside
          className={`fixed lg:sticky top-0 left-0 z-40 h-[100dvh] shrink-0 flex flex-col transition-transform duration-200 ${UI_TOKENS.sidebar} ${
            sidebarCollapsed ? 'lg:hidden' : 'w-[268px]'
          } ${
            sidebarOpenMobile ? 'translate-x-0 w-[280px]' : '-translate-x-full lg:translate-x-0'
          }`}
        >
          {/* Brand Header */}
          <div className="h-14 px-3.5 flex items-center justify-between gap-2 shrink-0 border-b border-slate-200/70 dark:border-[#20242e]">
            <button
              type="button"
              onClick={() => navigateToSection('chat')}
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
                aria-label="Close navigation menu"
                className={`${UI_TOKENS.iconBtn} lg:hidden`}
              >
                <CloseIcon className={ICON_SIZES.sm} />
              </button>
            </div>
          </div>

          {/* 8 Primary Navigation Sections + Compact Chat History */}
          <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
            <nav className="space-y-0.5" aria-label="Main navigation">
              {NAV_ITEMS.map((item) => {
                const Icon = ACTION_ICONS[item.icon];
                const isActive = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => navigateToSection(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                        : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-200/60 dark:hover:bg-[#1a1d25] hover:text-slate-900 dark:hover:text-[#eceef2]'
                    }`}
                  >
                    <Icon className={`${ICON_SIZES.sm} shrink-0`} />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Chat History */}
            <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-[#20242e]">
              <div className="px-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-[#848d9e]">
                <span className="font-medium">
                  {showArchivedChats ? `Archived (${archivedChats.length})` : 'Recent chats'}
                </span>
                <div className="flex items-center gap-2">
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
              </div>

              <div className="relative px-1">
                <SearchIcon className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder="Search chats…"
                  className={`w-full pl-8 pr-2.5 py-1.5 text-xs ${UI_TOKENS.input}`}
                />
              </div>

              {showArchivedChats ? (
                <div className="space-y-0.5">
                  {archivedChats.map((c) => (
                    <div key={c.id} className="flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-[#1a1d25] text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveChatId(c.id);
                          setSection('chat');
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
                    <div className="px-2.5 text-[10.5px] text-slate-400 dark:text-[#6b7280]">
                      {group}
                    </div>
                    {items.map((c) => {
                      const selected = section === 'chat' && activeConversation.id === c.id;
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
                                  setSection('chat');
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
          <div className="p-3 border-t border-slate-200 dark:border-[#20242e] text-[11px] text-slate-500 dark:text-[#848d9e] truncate shrink-0">
            {activeProject ? `Active app: ${activeProject.name}` : 'No active project'}
          </div>
        </aside>

        {/* Main Content Shell */}
        <div className="flex-1 min-w-0 h-[100dvh] flex flex-col overflow-hidden">
          {/* Compact Top Header + Scrollable Mobile Top Section Nav */}
          <div className={`sticky top-0 z-20 shrink-0 ${UI_TOKENS.header}`}>
            <header className="h-12 sm:h-14 px-2 sm:px-5 flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    if (window.innerWidth >= 1024) setSidebarCollapsed((v) => !v);
                    else setSidebarOpenMobile(true);
                  }}
                  className={`${UI_TOKENS.iconBtn} shrink-0`}
                  aria-label="Toggle navigation menu"
                >
                  <MenuIcon className={ICON_SIZES.sm} />
                </button>
                {section !== 'chat' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (section === 'dev-tools' && activeDevTool) {
                        setActiveDevTool(null);
                      } else {
                        navigateToSection('chat');
                      }
                    }}
                    className={`${UI_TOKENS.iconBtn} hidden sm:inline-flex shrink-0`}
                    title={section === 'dev-tools' && activeDevTool ? 'Back to Developer Tools' : 'Back to AI Chat'}
                    aria-label="Go back"
                  >
                    <BackIcon className={ICON_SIZES.sm} />
                  </button>
                )}
                <h1 className="text-[13px] sm:text-sm font-semibold text-slate-900 dark:text-[#eceef2] truncate min-w-0">
                  {pageTitle}
                </h1>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                {section === 'chat' && (
                  <button
                    type="button"
                    onClick={handleNewChat}
                    className={UI_TOKENS.iconBtn}
                    title="New chat"
                    aria-label="New chat"
                  >
                    <NewChatIcon className={ICON_SIZES.sm} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={cycleTheme}
                  className={UI_TOKENS.iconBtn}
                  title={`Theme: ${settings.theme} (click to switch)`}
                  aria-label="Switch theme"
                >
                  <ThemeIcon className={ICON_SIZES.sm} />
                </button>
                {section === 'builder' && activeProject ? (
                  <button
                    type="button"
                    onClick={() => void handleExportAndroidZip(activeProject)}
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    aria-label="Export ZIP"
                  >
                    <DownloadIcon className={ICON_SIZES.xs} />
                    <span className="hidden sm:inline">Export ZIP</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleConnectGithub()}
                    disabled={connectingGithub}
                    className="inline-flex items-center justify-center gap-1 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span className="truncate max-w-[78px] sm:max-w-[110px]">
                      {githubUser ? `@${githubUser}` : 'GitHub'}
                    </span>
                  </button>
                )}
              </div>
            </header>

            {/* Primary 8-Section Top Navigation Strip (Mobile / Tablet — replaces fixed bottom bar) */}
            <nav
              ref={mobileNavScrollRef}
              aria-label="Primary sections"
              className="lg:hidden flex items-center gap-1 px-2 pb-1.5 pt-0.5 overflow-x-auto no-scrollbar border-t border-slate-200/60 dark:border-[#20242e]"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = ACTION_ICONS[item.icon];
                const isActive = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => navigateToSection(item.id)}
                    className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-teal-500/15 text-teal-800 dark:text-teal-300 ring-1 ring-inset ring-teal-500/30'
                        : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-200/60 dark:hover:bg-[#1a1d25]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.shortLabel}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* App Builder Sub-Tabs */}
          {section === 'builder' && (
            <div className="px-2 sm:px-5 py-1.5 border-b border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#14171d] flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
              {BUILDER_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBuilderTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    builderTab === tab.id
                      ? 'bg-teal-500/12 text-teal-800 dark:text-teal-300'
                      : 'text-slate-600 dark:text-[#9ca3af] hover:bg-slate-100 dark:hover:bg-[#232833]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {/* Active Page Viewport */}
          {section === 'chat' ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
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
                onNavigate={navigateToModule}
                onLaunchTool={handleLaunchTool}
                onNotify={notify}
              />
            </div>
          ) : section === 'workspace' ? (
            <main className="flex-1 min-h-0 min-w-0 flex flex-col p-1.5 sm:p-3 lg:p-4 overflow-hidden">
              <ProgrammingWorkspaceView
                projects={projects}
                activeProjectId={activeProject?.id || ''}
                onSelectProject={(id) => setActiveProjectId(id)}
                onOpenAiProviders={() => navigateToSection('ai-providers')}
                onOpenFileManager={() => navigateToSection('file-manager')}
                onNotify={notify}
              />
            </main>
          ) : (
            <main className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-3 sm:p-5 lg:p-6 pb-safe max-w-[1440px] w-full mx-auto">
              {section === 'builder' && (
                <>
                  {builderTab === 'agent' && (
                    <AgentView
                      activeProject={activeProject}
                      onCreateProjectFromAgent={handleCreateProjectFromAgent}
                      onUpdateProjectFromAgent={handleUpdateProject}
                      onNavigate={navigateToModule}
                      onExportAndroidZip={handleExportAndroidZip}
                      onNotify={notify}
                    />
                  )}
                  {builderTab === 'projects' && (
                    <ProjectsManagerView
                      projects={projects}
                      activeProjectId={activeProject?.id || ''}
                      conversationCounts={conversationCounts}
                      onSelectProject={(id) => {
                        setActiveProjectId(id);
                        setBuilderTab('agent');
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
                  {builderTab === 'architect' &&
                    (activeProject ? (
                      <ArchitectView
                        project={activeProject}
                        onUpdateProject={handleUpdateProject}
                        onNavigate={navigateToModule}
                        onExportAndroidZip={() => handleExportAndroidZip(activeProject)}
                        onDownloadRepoZip={handleDownloadRepoZip}
                        onNotify={notify}
                      />
                    ) : (
                      renderNeedsProject()
                    ))}
                  {builderTab === 'database' &&
                    (activeProject ? (
                      <DatabaseView
                        project={activeProject}
                        onUpdateProject={handleUpdateProject}
                        onNotify={notify}
                      />
                    ) : (
                      renderNeedsProject()
                    ))}
                  {builderTab === 'logic' &&
                    (activeProject ? (
                      <LogicPluginsView
                        project={activeProject}
                        onUpdateProject={handleUpdateProject}
                        onNotify={notify}
                      />
                    ) : (
                      renderNeedsProject()
                    ))}
                  {builderTab === 'changes' &&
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
                  {builderTab === 'build' &&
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
                  {builderTab === 'engine' &&
                    (activeProject ? (
                      <ProEngineView
                        project={activeProject}
                        onUpdateProject={handleUpdateProject}
                        onNavigate={navigateToModule}
                        onNotify={notify}
                      />
                    ) : (
                      renderNeedsProject()
                    ))}
                </>
              )}

              {/* workspace renders directly in its dedicated full-height main viewport above */}

              {section === 'dev-tools' && (
                <DeveloperToolsView
                  project={activeProject}
                  activeTool={activeDevTool}
                  onSelectTool={setActiveDevTool}
                  onUpdateProject={handleUpdateProject}
                  onNavigateModule={navigateToModule}
                  onOpenChatCoding={() => {
                    setSettings((s) => ({ ...s, defaultAiMode: 'coding' }));
                    navigateToSection('chat');
                  }}
                  onNotify={notify}
                />
              )}

              {section === 'file-manager' && (
                <FileManagerView
                  activeProject={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onExportAndroidZip={handleExportAndroidZip}
                  onDownloadRepoZip={handleDownloadRepoZip}
                  onOpenInEditor={() => navigateToSection('workspace')}
                  onNotify={notify}
                />
              )}

              {section === 'github-center' && (
                <GitHubBuildCenterView
                  activeProject={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onConnectGithub={() => void handleConnectGithub()}
                  onNotify={notify}
                />
              )}

              {section === 'ai-providers' && <AIProvidersView onNotify={notify} />}

              {section === 'settings' && (
                <SettingsView
                  settings={settings}
                  onUpdateSettings={(patch) => setSettings((s) => ({ ...s, ...patch }))}
                  onClearChats={handleClearAllChats}
                  onOpenSection={(target) => navigateToSection(target)}
                  onNotify={notify}
                />
              )}
            </main>
          )}
        </div>

        {/* Toast Feedback (no bottom bar offset needed) */}
        {toast && (
          <div className="fixed bottom-4 right-3 sm:right-5 left-3 sm:left-auto max-w-sm z-50 flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900 dark:bg-[#232833] border border-slate-700 text-white text-xs font-medium shadow-lg">
            <SuccessIcon className="w-4 h-4 text-teal-400 shrink-0" />
            <span className="break-words">{toast}</span>
          </div>
        )}
      </div>
    </WorkspaceProvider>
  );
}
