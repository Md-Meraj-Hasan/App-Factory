import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { AndroidProject } from './types/factory';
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
import { WorkspaceProvider } from './contexts/WorkspaceContext';
import { ICON_SIZES, resolveTheme, ThemePreference, UI_TOKENS } from './ui/designTokens';
import { ACTION_ICONS, ActionIconName } from './ui/iconRegistry';
import { ChatWorkspaceView } from './components/chat/ChatWorkspaceView';
import { UnifiedContextMenu } from './components/universal';
import { ProjectsManagerView } from './components/factory/SecurityProjectsView';
import { GitHubBuildCenterView } from './components/factory/GitHubBuildCenterView';
import { SettingsView } from './components/factory/SettingsView';

const STORAGE_KEY_PROJECTS = 'nice_app_factory_agent_projects_v2';
const STORAGE_KEY_ACTIVE = 'nice_app_factory_agent_active_v2';

type TopSection = 'chat' | 'apps' | 'github-center' | 'settings';

const NAV_ITEMS: Array<{ id: TopSection; label: string; shortLabel: string; icon: ActionIconName }> = [
  { id: 'chat', label: 'APK Agent', shortLabel: 'Agent', icon: 'aiSpark' },
  { id: 'apps', label: 'My APKs', shortLabel: 'APKs', icon: 'android' },
  { id: 'github-center', label: 'Build & GitHub', shortLabel: 'Build', icon: 'github' },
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
  return [createConversation(null, 'New APK session')];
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
  const [settings, setSettings] = useState<AppSettings>(loadAppSettings);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [showArchivedChats, setShowArchivedChats] = useState(false);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [confirmDeleteChatId, setConfirmDeleteChatId] = useState<string | null>(null);
  const [pendingFixLog, setPendingFixLog] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [githubUser, setGithubUser] = useState<string | null>(null);
  const [connectingGithub, setConnectingGithub] = useState(false);
  const [deviceLogin, setDeviceLogin] = useState<{
    flowId: string;
    userCode: string;
    verificationUri: string;
    expiresAt: number;
  } | null>(null);

  const devicePollRef = useRef<number | null>(null);
  const deviceFlowIdRef = useRef<string | null>(null);
  const oauthPopupRef = useRef<Window | null>(null);
  const oauthPollRef = useRef<number | null>(null);
  const nativeOAuthTicketRef = useRef<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects.find((p) => !p.archived) || null,
    [projects, activeProjectId]
  );

  const activeConversation = useMemo(() => {
    const found = conversations.find((c) => c.id === activeChatId);
    return found || conversations[0] || createConversation(activeProject?.id || null, 'New APK session');
  }, [conversations, activeChatId, activeProject?.id]);

  const conversationCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const c of conversations) {
      if (c.projectId) map[c.projectId] = (map[c.projectId] || 0) + 1;
    }
    return map;
  }, [conversations]);

  const notify = useCallback(
    (msg: string) => {
      if (!settings.notificationsEnabled) return;
      setToast(msg);
    },
    [settings.notificationsEnabled]
  );

  const navigateToSection = useCallback((next: TopSection) => {
    setSection(next);
    setSidebarOpenMobile(false);
  }, []);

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

  const stopDevicePolling = () => {
    if (devicePollRef.current !== null) {
      window.clearTimeout(devicePollRef.current);
      devicePollRef.current = null;
    }
  };

  const pollDeviceLogin = async (flowId: string, expiresAt: number) => {
    if (deviceFlowIdRef.current !== flowId) return;

    try {
      const response = await fetch(getApiUrl('/api/auth/device/poll'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId }),
      });
      const payload = await response.json().catch(() => ({}));

      if (deviceFlowIdRef.current !== flowId) return;

      if (payload?.status === 'complete' && response.ok) {
        stopDevicePolling();
        deviceFlowIdRef.current = null;
        setDeviceLogin(null);
        setGithubUser(payload?.user?.login || null);
        setConnectingGithub(false);
        await Browser.close().catch(() => undefined);
        setToast('GitHub connected successfully.');
        void checkGithubStatus();
        return;
      }

      if (payload?.status === 'pending' && (response.status === 202 || response.status === 429)) {
        const retrySeconds = Math.max(2, Math.min(60, Number(payload.retryAfter) || 5));
        const remaining = expiresAt - Date.now();
        if (remaining <= 0) {
          throw new Error('GitHub device code expired. Please connect again.');
        }
        devicePollRef.current = window.setTimeout(
          () => void pollDeviceLogin(flowId, expiresAt),
          Math.min(retrySeconds * 1000, remaining)
        );
        return;
      }

      throw new Error(payload?.error || 'GitHub authorization failed.');
    } catch (err) {
      if (deviceFlowIdRef.current !== flowId) return;

      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        devicePollRef.current = window.setTimeout(
          () => void pollDeviceLogin(flowId, expiresAt),
          Math.min(5000, remaining)
        );
        setToast('Connection interrupted. Retrying GitHub login...');
        return;
      }

      stopDevicePolling();
      deviceFlowIdRef.current = null;
      setDeviceLogin(null);
      setConnectingGithub(false);
      await Browser.close().catch(() => undefined);
      setToast('GitHub device code expired. Please connect again.');
    }
  };

  const cancelDeviceLogin = async () => {
    const flowId = deviceFlowIdRef.current;
    stopDevicePolling();
    deviceFlowIdRef.current = null;
    setDeviceLogin(null);
    setConnectingGithub(false);
    if (flowId) {
      await fetch(getApiUrl('/api/auth/device/cancel'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flowId }),
      }).catch(() => undefined);
    }
    await Browser.close().catch(() => undefined);
  };

  const copyDeviceCode = async () => {
    if (!deviceLogin?.userCode) return;
    try {
      await navigator.clipboard.writeText(deviceLogin.userCode);
      setToast('GitHub verification code copied.');
    } catch {
      const input = document.createElement('textarea');
      input.value = deviceLogin.userCode;
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      const copied = document.execCommand('copy');
      input.remove();
      setToast(copied ? 'GitHub verification code copied.' : 'Could not copy code. Please copy it manually.');
    }
  };

  useEffect(() => {
    return () => {
      stopDevicePolling();
      deviceFlowIdRef.current = null;
    };
  }, []);

  const handleConnectGithub = async () => {
    if (githubUser) {
      navigateToSection('github-center');
      return;
    }

    setConnectingGithub(true);

    if (isNativeApk()) {
      try {
        const response = await fetch(getApiUrl('/api/auth/device/start'), {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.flowId || !payload?.userCode || !payload?.verificationUri) {
          throw new Error(payload?.error || 'Could not start GitHub device login.');
        }

        const flow = {
          flowId: payload.flowId as string,
          userCode: payload.userCode as string,
          verificationUri: payload.verificationUri as string,
          expiresAt: Date.now() + Math.max(60, Number(payload.expiresIn) || 900) * 1000,
        };

        deviceFlowIdRef.current = flow.flowId;
        setDeviceLogin(flow);

        const intervalSeconds = Math.max(2, Math.min(60, Number(payload.interval) || 5));
        devicePollRef.current = window.setTimeout(
          () => void pollDeviceLogin(flow.flowId, flow.expiresAt),
          intervalSeconds * 1000
        );

        await Browser.open({
          url: flow.verificationUri,
          presentationStyle: 'fullscreen',
        });
      } catch (err) {
        if (deviceFlowIdRef.current) {
          await cancelDeviceLogin();
        } else {
          setConnectingGithub(false);
        }
        setToast(err instanceof Error ? err.message : 'Could not start GitHub device login.');
      }
      return;
    }

    const res = await getApiJson<{ url: string }>('/api/auth/url');
    if (!res.ok) {
      setConnectingGithub(false);
      navigateToSection('github-center');
      setToast(res.fallbackToLocal ? 'Backend server unreachable for GitHub sign-in.' : res.error);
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
    const fresh = createConversation(activeProject?.id || null, 'New APK session');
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
        const fresh = createConversation(activeProject?.id || null, 'New APK session');
        setActiveChatId(fresh.id);
        return [fresh];
      }
      if (activeChatId === id) setActiveChatId(rest[0].id);
      return rest;
    });
    setConfirmDeleteChatId(null);
    notify('Session deleted.');
  };

  const handleClearAllChats = () => {
    const fresh = createConversation(activeProject?.id || null, 'New APK session');
    setConversations([fresh]);
    setActiveChatId(fresh.id);
    notify('Cleared all APK Agent sessions.');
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
      summary: `Standalone native Android APK project for ${name}.`,
      description: `Standalone native Android APK project for ${name}.`,
      language: 'kotlin',
      minSdk: 24,
      targetSdk: 35,
      primaryColor: '#0D9488',
      planApproved: true,
      features: [`Native Android UI for ${name}`],
      architectureNotes: ['Created in My APKs'],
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
    setSettings((s) => ({ ...s, defaultAiMode: 'apk-update' }));
    setSection('chat');
    notify(`Created APK: ${name}`);
  };

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => {
      const rest = prev.filter((p) => p.id !== id);
      if (activeProjectId === id) setActiveProjectId(rest[0]?.id || '');
      return rest;
    });
    notify('Removed APK project.');
  };

  const handleExportAndroidZip = async (proj: AndroidProject | null = activeProject) => {
    if (!proj) {
      notify('Create an APK project first before exporting ZIP.');
      setSection('chat');
      return;
    }
    try {
      const fileName = await exportAndroidProjectZip(proj);
      notify(`Exported ${fileName}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to export ZIP.');
    }
  };

  const handleFixInAgent = (logText: string) => {
    setPendingFixLog(logText);
    setSettings((s) => ({ ...s, defaultAiMode: 'apk-fix' }));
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
        return activeProject ? `APK Agent · ${activeProject.name}` : 'APK Agent';
      case 'apps':
        return 'My APKs';
      case 'github-center':
        return 'Build & GitHub';
      case 'settings':
        return 'Settings';
    }
  })();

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
        {sidebarOpenMobile && (
          <div
            onClick={() => setSidebarOpenMobile(false)}
            className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] lg:hidden"
          />
        )}

        <aside
          className={`fixed lg:sticky top-0 left-0 z-40 h-[100dvh] shrink-0 flex flex-col transition-transform duration-200 ${UI_TOKENS.sidebar} ${
            sidebarCollapsed ? 'lg:hidden' : 'w-[264px]'
          } ${
            sidebarOpenMobile ? 'translate-x-0 w-[276px]' : '-translate-x-full lg:translate-x-0'
          }`}
        >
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
                title="New APK session"
                aria-label="New APK session"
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

            <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-[#20242e]">
              <div className="px-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-[#848d9e]">
                <span className="font-medium">
                  {showArchivedChats ? `Archived (${archivedChats.length})` : 'APK Sessions'}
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

              <div className="relative px-1">
                <SearchIcon className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder="Search sessions…"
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
                              <span className="text-red-700 dark:text-red-300">Delete session?</span>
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

          <div className="p-3 border-t border-slate-200 dark:border-[#20242e] text-[11px] text-slate-500 dark:text-[#848d9e] truncate shrink-0">
            {activeProject ? `Active APK: ${activeProject.name}` : 'No active APK selected'}
          </div>
        </aside>

        <div className="flex-1 min-w-0 h-[100dvh] flex flex-col overflow-hidden">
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
                    onClick={() => navigateToSection('chat')}
                    className={`${UI_TOKENS.iconBtn} hidden sm:inline-flex shrink-0`}
                    title="Back to APK Agent"
                    aria-label="Back to APK Agent"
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
                    title="New APK session"
                    aria-label="New APK session"
                  >
                    <NewChatIcon className={ICON_SIZES.sm} />
                  </button>
                )}
                {activeProject && (
                  <button
                    type="button"
                    onClick={() => void handleExportAndroidZip(activeProject)}
                    className="hidden sm:inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2a2f3b] bg-white dark:bg-[#181b22] text-slate-700 dark:text-[#d1d5db] hover:bg-slate-100 dark:hover:bg-[#232833] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    title="Export active APK source ZIP"
                  >
                    <DownloadIcon className={ICON_SIZES.xs} />
                    <span>ZIP</span>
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
              </div>
            </header>

            {/* Compact 4-Section Mobile Top Nav Strip (no fixed bottom bar) */}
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
                    className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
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

          {section === 'chat' ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <ChatWorkspaceView
                conversation={activeConversation}
                activeProject={activeProject}
                defaultAiMode={settings.defaultAiMode}
                sendOnEnter={settings.sendOnEnter}
                pendingFixLog={pendingFixLog}
                onClearPendingFixLog={() => setPendingFixLog(null)}
                onChangeMode={(m) => setSettings((s) => ({ ...s, defaultAiMode: m }))}
                onUpdateConversation={handleUpdateConversation}
                onCreateProjectFromAgent={handleCreateProjectFromAgent}
                onUpdateProject={handleUpdateProject}
                onOpenBuildCenter={() => navigateToSection('github-center')}
                onExportAndroidZip={(proj) => void handleExportAndroidZip(proj)}
                onNotify={notify}
              />
            </div>
          ) : (
            <main className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden p-3 sm:p-5 lg:p-6 pb-safe max-w-[1440px] w-full mx-auto">
              {section === 'apps' && (
                <ProjectsManagerView
                  projects={projects}
                  activeProjectId={activeProject?.id || ''}
                  conversationCounts={conversationCounts}
                  onSelectProject={(id) => {
                    setActiveProjectId(id);
                    setSettings((s) => ({ ...s, defaultAiMode: 'apk-update' }));
                    setSection('chat');
                  }}
                  onCreateProject={handleCreateBlankProject}
                  onUpdateProject={handleUpdateProject}
                  onBuildProject={(proj) => {
                    setActiveProjectId(proj.id);
                    navigateToSection('github-center');
                  }}
                  onExportProject={(proj) => void handleExportAndroidZip(proj)}
                  onDeleteProject={handleDeleteProject}
                  onImportProjects={(imported) => {
                    setProjects(imported);
                    setActiveProjectId(imported[0]?.id || '');
                  }}
                  onNotify={notify}
                />
              )}

              {section === 'github-center' && (
                <GitHubBuildCenterView
                  activeProject={activeProject}
                  onUpdateProject={handleUpdateProject}
                  onConnectGithub={() => void handleConnectGithub()}
                  onFixInAgent={handleFixInAgent}
                  onNotify={notify}
                />
              )}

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

        {deviceLogin && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="github-device-title"
              className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-[#303746] bg-white dark:bg-[#181b22] p-5 shadow-2xl"
            >
              <h2 id="github-device-title" className="text-base font-semibold text-slate-900 dark:text-white">
                Connect GitHub
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                Open GitHub verification and enter this one-time code:
              </p>
              <div className="mt-4 rounded-xl bg-slate-100 dark:bg-[#242a35] px-4 py-3 text-center">
                <div className="text-2xl font-bold tracking-[0.2em] text-slate-900 dark:text-white">
                  {deviceLogin.userCode}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void copyDeviceCode()}
                className="mt-3 w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Copy Code
              </button>
              <button
                type="button"
                onClick={() => void Browser.open({
                  url: deviceLogin.verificationUri,
                  presentationStyle: 'fullscreen',
                })}
                className="mt-2 w-full rounded-xl border border-slate-300 dark:border-[#3a4352] px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200"
              >
                Open GitHub Verification
              </button>
              <p className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">
                Waiting for GitHub authorization…
              </p>
              <button
                type="button"
                onClick={() => void cancelDeviceLogin()}
                className="mt-3 w-full rounded-xl px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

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
