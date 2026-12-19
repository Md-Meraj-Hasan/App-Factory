import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  Download,
  FolderArchive,
  FolderKanban,
  LayoutGrid,
  Menu,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Sun,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { AndroidProject, ModuleId } from './types/factory';
import { DEFAULT_PROJECTS } from './data/defaultProjects';
import { exportAndroidProjectZip } from './services/androidGenerator';
import { ArchitectView } from './components/factory/ArchitectView';
import { ChangesRebuildView } from './components/factory/ChangesRebuildView';
import { DesignerView } from './components/factory/DesignerView';
import { CodeStudioView } from './components/factory/CodeStudioView';
import { DatabaseView } from './components/factory/DatabaseView';
import { LogicPluginsView } from './components/factory/LogicPluginsView';
import { BuildEngineView } from './components/factory/BuildEngineView';
import { RepairView } from './components/factory/RepairView';
import { ProjectsManagerView, SecurityView } from './components/factory/SecurityProjectsView';

const STORAGE_KEY_PROJECTS = 'nice_app_factory_projects_v1';
const STORAGE_KEY_ACTIVE = 'nice_app_factory_active_project_v1';
const STORAGE_KEY_THEME = 'nice_app_factory_theme_v1';

const NAV_ITEMS: { id: ModuleId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'architect', label: 'AI Architect', icon: Sparkles },
  { id: 'changes', label: 'Change & Rebuild', icon: RefreshCw },
  { id: 'designer', label: 'GUI Designer', icon: LayoutGrid },
  { id: 'code', label: 'Code Studio', icon: Code2 },
  { id: 'database', label: 'Database Studio', icon: Database },
  { id: 'logic', label: 'Logic & Plugins', icon: Workflow },
  { id: 'build', label: 'Build Engine', icon: Cpu },
  { id: 'repair', label: 'AI Repair', icon: Wrench },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
];

function loadInitialProjects(): AndroidProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROJECTS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].id) {
        return parsed.map((p: AndroidProject) => ({
          ...p,
          revisions: Array.isArray(p.revisions) ? p.revisions : [],
        }));
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_PROJECTS;
}

export default function App() {
  const [projects, setProjects] = useState<AndroidProject[]>(loadInitialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_ACTIVE) || DEFAULT_PROJECTS[0].id;
    } catch {
      return DEFAULT_PROJECTS[0].id;
    }
  });
  const [activeModule, setActiveModule] = useState<ModuleId>('architect');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_THEME) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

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

  const handleCreateProject = (name: string) => {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'customapp';
    const created: AndroidProject = {
      ...DEFAULT_PROJECTS[0],
      id: `proj-${Date.now()}`,
      name,
      packageName: `com.nicefactory.${slug}`,
      summary: `Native Android workspace for ${name}. Use AI Architect or GUI Designer to customize screens, Room tables, and plugins.`,
      planApproved: false,
      plugins: ['room'],
      screens: [
        {
          id: `scr-${Date.now()}`,
          name: 'Main Screen',
          layoutName: 'activity_main',
          description: `Primary screen for ${name}.`,
          components: [
            { id: `c1-${Date.now()}`, type: 'toolbar', viewId: 'topAppBar', label: name, widthMode: 'match_parent', marginTopDp: 0 },
            { id: `c2-${Date.now()}`, type: 'text', viewId: 'welcomeText', label: `Welcome to ${name}`, widthMode: 'match_parent', marginTopDp: 16 },
            { id: `c3-${Date.now()}`, type: 'button', viewId: 'btnGetStarted', label: 'Get Started', widthMode: 'match_parent', marginTopDp: 16 },
          ],
        },
      ],
      tables: [
        {
          id: `tbl-${Date.now()}`,
          name: 'Item',
          tableName: 'items',
          columns: [
            { id: `ic1-${Date.now()}`, name: 'id', type: 'Long', isPrimary: true, nullable: false },
            { id: `ic2-${Date.now()}`, name: 'title', type: 'String', isPrimary: false, nullable: false },
          ],
        },
      ],
      workflows: [],
      fileOverrides: {},
      snapshots: [],
      revisions: [],
      updatedAt: new Date().toISOString(),
    };
    setProjects((prev) => [created, ...prev]);
    setActiveProjectId(created.id);
    setActiveModule('architect');
    notify(`Created isolated project workspace: ${name}`);
  };

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => {
      if (prev.length <= 1) return prev;
      const rest = prev.filter((p) => p.id !== id);
      if (activeProjectId === id) setActiveProjectId(rest[0].id);
      return rest;
    });
    notify('Removed project workspace.');
  };

  const handleExportAndroidZip = async () => {
    try {
      const fileName = await exportAndroidProjectZip(activeProject);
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

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeModule)?.label || 'Workspace';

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
            onClick={() => setActiveModule('architect')}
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
            Active: {activeProject.name}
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
              <span className="text-slate-400 hidden sm:inline">/</span>
              <span className="text-slate-600 dark:text-slate-300 truncate max-w-[160px] sm:max-w-[240px]">
                {activeProject.name}
              </span>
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
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleExportAndroidZip}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export ZIP
            </button>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {activeModule === 'architect' && (
            <ArchitectView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onNavigate={setActiveModule}
              onExportAndroidZip={handleExportAndroidZip}
              onDownloadRepoZip={handleDownloadRepoZip}
              onNotify={notify}
            />
          )}
          {activeModule === 'changes' && (
            <ChangesRebuildView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onExportAndroidZip={handleExportAndroidZip}
              onDownloadRepoZip={handleDownloadRepoZip}
              onNotify={notify}
            />
          )}
          {activeModule === 'designer' && (
            <DesignerView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onNotify={notify}
            />
          )}
          {activeModule === 'code' && (
            <CodeStudioView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onNotify={notify}
            />
          )}
          {activeModule === 'database' && (
            <DatabaseView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onNotify={notify}
            />
          )}
          {activeModule === 'logic' && (
            <LogicPluginsView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onNotify={notify}
            />
          )}
          {activeModule === 'build' && (
            <BuildEngineView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onExportAndroidZip={handleExportAndroidZip}
              onDownloadRepoZip={handleDownloadRepoZip}
            />
          )}
          {activeModule === 'repair' && (
            <RepairView
              project={activeProject}
              onUpdateProject={handleUpdateProject}
              onNotify={notify}
            />
          )}
          {activeModule === 'security' && <SecurityView project={activeProject} />}
          {activeModule === 'projects' && (
            <ProjectsManagerView
              projects={projects}
              activeProjectId={activeProject.id}
              onSelectProject={(id) => {
                setActiveProjectId(id);
                setActiveModule('architect');
              }}
              onCreateProject={handleCreateProject}
              onDeleteProject={handleDeleteProject}
              onImportProjects={(imported) => {
                setProjects(imported);
                setActiveProjectId(imported[0].id);
              }}
              onNotify={notify}
            />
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
