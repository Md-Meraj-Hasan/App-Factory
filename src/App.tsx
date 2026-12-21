import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import {
  Bot,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  Download,
  FileCode2,
  FolderArchive,
  FolderKanban,
  Github,
  Layers,
  LayoutGrid,
  Loader2,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { AndroidProject, ModuleId } from './types/factory';
import { exportAndroidProjectZip } from './services/androidGenerator';
import { getApiJson, getApiUrl, isNativeApk } from './services/aiClient';
import { AgentView } from './components/factory/AgentView';
import { ProgrammingWorkspaceView } from './components/factory/ProgrammingWorkspaceView';
import { ArchitectView } from './components/factory/ArchitectView';
import { ChangesRebuildView } from './components/factory/ChangesRebuildView';
import { DesignerView } from './components/factory/DesignerView';
import { CodeStudioView } from './components/factory/CodeStudioView';
import { CodeWorkspaceView } from './components/factory/CodeWorkspaceView';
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
const STORAGE_KEY_THEME = 'nice_app_factory_theme_v1';

const NAV_ITEMS: { id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'agent', label: 'AI Agent', icon: Bot },
  { id: 'workspace', label: 'Programming Workspace', icon: FileCode2 },
  { id: 'architect', label: 'App Spec', icon: Sparkles },
  { id: 'changes', label: 'Change & Rebuild', icon: RefreshCw },
  { id: 'designer', label: 'GUI Designer', icon: LayoutGrid },
  { id: 'code', label: 'Android Code Studio', icon: Code2 },
  { id: 'workspace', label: 'Programming Workspace', icon: Code2 },
  { id: 'database', label: 'Database Studio', icon: Database },
  { id: 'logic', label: 'Logic & Plugins', icon: Workflow },
  { id: 'build', label: 'Build Engine', icon: Cpu },
  { id: 'repair', label: 'AI Repair', icon: Wrench },
  { id: 'tools', label: 'Tools & Analyzer', icon: Terminal },
  { id: 'engine', label: 'Pro Engine & Agents', icon: Layers },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'settings', label: 'Settings', icon: Settings },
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
  // Start completely fresh — never force or merge a pre-made app template!
  return [];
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
  const [activeModule, setActiveModule] = useState<ModuleId>('agent');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_THEME) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [githubUser, setGithubUser] = useState<string | null>(null);
  const [connectingGithub, setConnectingGithub] = useState(false);
  const oauthPopupRef = useRef<Window | null>(null);
  const oauthPollRef = useRef<number | null>(null);
  const nativeOAuthTicketRef = useRef<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0] || null,
    [projects, activeProjectId]
  );

  const stopOAuthPoll = () => {
    if (oauthPollRef.current !== null) {
      window.clearInterval(oauthPollRef.current);
      oauthPollRef.current = null;
    }
  };

  const checkGithubStatus = React.useCallback(async () => {
    const res = await getApiJson<{
      connected: boolean;
      user: { login: string } | null;
    }>('/api/auth/status');
    if (res.ok) {
      setGithubUser(res.data.connected && res.data.user ? res.data.user.login : null);
    }
  }, []);

  useEffect(() => {
    void checkGithubStatus();
  }, [checkGithubStatus]);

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
        if (active) setToast(err instanceof Error ? err.message : 'GitHub connection failed. Please try again.');
      } finally {
        if (active) setConnectingGithub(false);
      }
    };
    let listener: { remove: () => Promise<void> } | undefined;
    void CapacitorApp.addListener('appUrlOpen', (event) => {
      void handleNativeOAuthUrl(event.url);
    }).then((registered) => {
      listener = registered;
    });
    void CapacitorApp.getLaunchUrl().then((launch) => {
      if (active && launch?.url) void handleNativeOAuthUrl(launch.url);
    }).catch(() => undefined);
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

  const handleHeaderGithubClick = async () => {
    if (githubUser) {
      setActiveModule('settings');
      return;
    }
    setConnectingGithub(true);
    const nativeClient = isNativeApk();
    const endpoint = nativeClient ? '/api/auth/url?platform=native' : '/api/auth/url';
    const res = await getApiJson<{ url: string }>(endpoint);
    if (!res.ok) {
      setConnectingGithub(false);
      setActiveModule('settings');
      setToast(
        res.fallbackToLocal
          ? 'Open Settings to configure your Cloud Build Server URL and GitHub setup.'
          : res.error
      );
      return;
    }
    if (nativeClient) {
      try {
        await Browser.open({ url: res.data.url, presentationStyle: 'fullscreen' });
      } catch (err) {
        setConnectingGithub(false);
        setToast(err instanceof Error ? err.message : 'Could not open the secure browser for GitHub.');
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

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_KEY_THEME, theme);
    } catch {
      // Ignore storage write errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(projects));
    } catch {
      // Ignore storage write errors
    }
  }, [projects]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_ACTIVE, activeProjectId);
    } catch {
      // Ignore storage write errors
    }
  }, [activeProjectId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const notify = (msg: string) => setToast(msg);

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
      summary: `Fresh standalone native Android workspace for ${name}.`,
      language: 'kotlin',
      minSdk: 24,
      targetSdk: 35,
      primaryColor: '#0D9488',
      planApproved: true,
      features: [`Native Android UI for ${name}`],
      architectureNotes: ['Created blank from scratch (no merged templates)'],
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
    setActiveModule('designer');
    notify(`Created blank project: ${name}`);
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
      notify('Pehle AI Agent ko command dekar naya app banayein.');
      setActiveModule('agent');
      return;
    }
    try {
      const fileName = await exportAndroidProjectZip(proj);
      notify(`Exported ${fileName}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to export Android project ZIP.');
    }
  };

  const handleDownloadRepoZip = () => {
    const link = document.createElement('a');
    link.href = '/api/repo-zip';
    link.download = 'Nice-App-Factory-GitHub-Repo.zip';
    document.body.appendChild(link);
    link.click();
    link.remove();
    notify('Downloading Nice-App-Factory-GitHub-Repo.zip...');
  };

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeModule)?.label || 'AI Agent';

  const renderNeedsProject = () => (
    <div className="max-w-lg mx-auto mt-12 p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-4">
      <Bot className="w-8 h-8 mx-auto text-teal-600 dark:text-teal-400" />
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
        Abhi koi app generate nahi hua hai
      </h2>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        AI Agent ko apna command dein taaki wo bilkul naya standalone Native Android project bana sake.
      </p>
      <button
        type="button"
        onClick={() => setActiveModule('agent')}
        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
      >
        Open AI Agent
      </button>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/60 lg:hidden"
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-[252px] shrink-0 flex flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] transition-transform duration-200 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveModule('agent')}
            className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Nice App Factory
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white"
            aria-label="Close menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveModule(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-teal-500/10 text-teal-700 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <button
            type="button"
            onClick={handleDownloadRepoZip}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            Download GitHub ZIP
          </button>
          <p className="text-[11px] text-slate-400 dark:text-slate-500 px-1 text-center truncate">
            {activeProject ? `Active: ${activeProject.name}` : 'No app built yet'}
          </p>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="sticky top-0 z-20 h-14 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <button
                type="button"
                onClick={() => setActiveModule('projects')}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer hidden sm:inline"
              >
                Projects
              </button>
              {activeProject && (
                <>
                  <span className="text-slate-400 hidden sm:inline">/</span>
                  <span className="text-slate-600 dark:text-slate-300 truncate max-w-[160px] sm:max-w-[240px]">
                    {activeProject.name}
                  </span>
                </>
              )}
              <span className="text-slate-400">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0">
                {activeNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label="Toggle theme"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {activeModule !== 'agent' && activeModule !== 'settings' && activeProject ? (
              <button
                type="button"
                onClick={() => handleExportAndroidZip(activeProject)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export ZIP
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleHeaderGithubClick()}
                disabled={connectingGithub}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
              >
                {connectingGithub ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Github className="w-3.5 h-3.5" />
                )}
                <span>{githubUser ? `@${githubUser}` : 'Connect GitHub'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {activeModule === 'agent' && (
            <AgentView
              activeProject={activeProject}
              onCreateProjectFromAgent={handleCreateProjectFromAgent}
              onUpdateProjectFromAgent={handleUpdateProject}
              onNavigate={setActiveModule}
              onExportAndroidZip={handleExportAndroidZip}
              onNotify={notify}
            />
          )}
          {activeModule === 'workspace' && (
            <ProgrammingWorkspaceView onNotify={notify} />
          )}
          {activeModule === 'architect' &&
            (activeProject ? (
              <ArchitectView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNavigate={setActiveModule}
                onExportAndroidZip={() => handleExportAndroidZip(activeProject)}
                onDownloadRepoZip={handleDownloadRepoZip}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'changes' &&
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
          {activeModule === 'designer' &&
            (activeProject ? (
              <DesignerView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'code' &&
            (activeProject ? (
              <CodeStudioView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'workspace' && <CodeWorkspaceView onNotify={notify} />}
          {activeModule === 'database' &&
            (activeProject ? (
              <DatabaseView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'logic' &&
            (activeProject ? (
              <LogicPluginsView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'build' &&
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
          {activeModule === 'repair' &&
            (activeProject ? (
              <RepairView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'tools' &&
            (activeProject ? (
              <ToolboxView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNavigate={setActiveModule}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'engine' &&
            (activeProject ? (
              <ProEngineView
                project={activeProject}
                onUpdateProject={handleUpdateProject}
                onNavigate={setActiveModule}
                onNotify={notify}
              />
            ) : (
              renderNeedsProject()
            ))}
          {activeModule === 'security' &&
            (activeProject ? <SecurityView project={activeProject} /> : renderNeedsProject())}
          {activeModule === 'projects' && (
            <ProjectsManagerView
              projects={projects}
              activeProjectId={activeProject?.id || ''}
              onSelectProject={(id) => {
                setActiveProjectId(id);
                setActiveModule('agent');
              }}
              onCreateProject={handleCreateBlankProject}
              onDeleteProject={handleDeleteProject}
              onImportProjects={(imported) => {
                setProjects(imported);
                setActiveProjectId(imported[0]?.id || '');
              }}
              onNotify={notify}
            />
          )}
          {activeModule === 'settings' && (
            <SettingsView theme={theme} onSetTheme={setTheme} onNotify={notify} />
          )}
        </main>
      </div>

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-slate-800 border border-slate-700 text-white text-xs font-medium shadow-lg">
          <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
