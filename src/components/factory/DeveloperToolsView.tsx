import React, { useState } from 'react';
import { AndroidProject, ModuleId } from '../../types/factory';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';
import { ACTION_ICONS, ActionIconName } from '../../ui/iconRegistry';
import { CodeStudioView } from './CodeStudioView';
import { RepairView } from './RepairView';
import { DesignerView } from './DesignerView';
import { ToolboxView } from './ToolboxView';
import { SecurityView } from './SecurityProjectsView';

export type DevToolId =
  | 'code-generator'
  | 'code-fixer'
  | 'build-log-analyzer'
  | 'project-analyzer'
  | 'dependency-analyzer'
  | 'manifest-analyzer'
  | 'ui-designer'
  | 'file-inspector'
  | 'apk-diagnostics';

interface ToolCardSpec {
  id: DevToolId;
  label: string;
  description: string;
  icon: ActionIconName;
  requiresProject: boolean;
}

const DEV_TOOLS: ToolCardSpec[] = [
  {
    id: 'code-generator',
    label: 'Code Generator',
    description: 'Generate and edit Kotlin, Java, XML, and Gradle files inside Code Studio.',
    icon: 'aiSpark',
    requiresProject: true,
  },
  {
    id: 'code-fixer',
    label: 'Code Issue Fixer',
    description: 'Parse real build errors and run targeted source-code self-repair patches.',
    icon: 'fix',
    requiresProject: true,
  },
  {
    id: 'build-log-analyzer',
    label: 'Build Log Analyzer',
    description: 'Analyze Android Logcat stack traces, KSP errors, and Gradle failure logs.',
    icon: 'terminal',
    requiresProject: true,
  },
  {
    id: 'project-analyzer',
    label: 'Project Analyzer',
    description: 'Inspect file counts, layouts, Room entities, RTL readiness, and quality gates.',
    icon: 'search',
    requiresProject: true,
  },
  {
    id: 'dependency-analyzer',
    label: 'Dependency Analyzer',
    description: 'Review enabled Gradle dependencies, libraries, and open-source licenses.',
    icon: 'layers',
    requiresProject: true,
  },
  {
    id: 'manifest-analyzer',
    label: 'Android Manifest Analyzer',
    description: 'Audit requested permissions, exported flags, and static manifest security.',
    icon: 'security',
    requiresProject: true,
  },
  {
    id: 'ui-designer',
    label: 'UI Designer',
    description: 'Visually design Android screens, Material components, and XML/Compose previews.',
    icon: 'designer',
    requiresProject: true,
  },
  {
    id: 'file-inspector',
    label: 'File Inspector',
    description: 'Inspect UI screenshots in a temporary auto-deleting session and review docs.',
    icon: 'image',
    requiresProject: true,
  },
  {
    id: 'apk-diagnostics',
    label: 'APK Diagnostics',
    description: 'Access verified Gradle, ADB, Emulator, and device diagnostic commands.',
    icon: 'android',
    requiresProject: true,
  },
];

interface DeveloperToolsViewProps {
  project: AndroidProject | null;
  activeTool: DevToolId | null;
  onSelectTool: (tool: DevToolId | null) => void;
  onUpdateProject: (updated: AndroidProject) => void;
  onNavigateModule: (mod: ModuleId) => void;
  onOpenChatCoding: () => void;
  onNotify: (msg: string) => void;
}

export const DeveloperToolsView: React.FC<DeveloperToolsViewProps> = ({
  project,
  activeTool,
  onSelectTool,
  onUpdateProject,
  onNavigateModule,
  onOpenChatCoding,
  onNotify,
}) => {
  const [query, setQuery] = useState('');
  const BackIcon = ACTION_ICONS.back;
  const SearchIcon = ACTION_ICONS.search;
  const ToolsIcon = ACTION_ICONS.tools;

  if (activeTool) {
    const meta = DEV_TOOLS.find((t) => t.id === activeTool);
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#2a2f3b]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onSelectTool(null)}
              className={UI_TOKENS.btnSecondary}
            >
              <BackIcon className={ICON_SIZES.xs} />
              <span>Developer Tools</span>
            </button>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#eceef2] truncate">
              {meta?.label}
            </h2>
          </div>
          {activeTool === 'code-generator' && (
            <button type="button" onClick={onOpenChatCoding} className={UI_TOKENS.btnSecondary}>
              Open AI Chat (Coding)
            </button>
          )}
        </div>

        {!project && meta?.requiresProject ? (
          <div className={`max-w-lg mx-auto mt-8 p-7 rounded-2xl text-center space-y-4 ${UI_TOKENS.surface}`}>
            <h3 className="text-base font-semibold text-slate-900 dark:text-[#eceef2]">
              No active project selected
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#848d9e]">
              Create or select an Android project inside App Builder before running {meta.label}.
            </p>
            <button type="button" onClick={() => onNavigateModule('agent')} className={UI_TOKENS.btnPrimary}>
              Open App Builder
            </button>
          </div>
        ) : project ? (
          <>
            {activeTool === 'code-generator' && (
              <CodeStudioView project={project} onUpdateProject={onUpdateProject} onNotify={onNotify} />
            )}
            {activeTool === 'code-fixer' && (
              <RepairView project={project} onUpdateProject={onUpdateProject} onNotify={onNotify} />
            )}
            {activeTool === 'build-log-analyzer' && (
              <ToolboxView
                project={project}
                onUpdateProject={onUpdateProject}
                onNavigate={onNavigateModule}
                onNotify={onNotify}
                focusedTab="crash"
                hideTabBar
              />
            )}
            {activeTool === 'project-analyzer' && (
              <ToolboxView
                project={project}
                onUpdateProject={onUpdateProject}
                onNavigate={onNavigateModule}
                onNotify={onNotify}
                focusedTab="analyzer"
                hideTabBar
              />
            )}
            {activeTool === 'dependency-analyzer' && (
              <SecurityView project={project} focusedSection="dependencies" />
            )}
            {activeTool === 'manifest-analyzer' && (
              <SecurityView project={project} focusedSection="manifest" />
            )}
            {activeTool === 'ui-designer' && (
              <DesignerView project={project} onUpdateProject={onUpdateProject} onNotify={onNotify} />
            )}
            {activeTool === 'file-inspector' && (
              <ToolboxView
                project={project}
                onUpdateProject={onUpdateProject}
                onNavigate={onNavigateModule}
                onNotify={onNotify}
                focusedTab="inspector"
                hideTabBar
              />
            )}
            {activeTool === 'apk-diagnostics' && (
              <ToolboxView
                project={project}
                onUpdateProject={onUpdateProject}
                onNavigate={onNavigateModule}
                onNotify={onNotify}
                focusedTab="commands"
                hideTabBar
              />
            )}
          </>
        ) : null}
      </div>
    );
  }

  const filtered = DEV_TOOLS.filter((t) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return t.label.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
  });

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2] flex items-center gap-2">
            <ToolsIcon className={ICON_SIZES.md} />
            <span>Developer Tools</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            Dedicated engineering analyzers, designers, diagnostics, and repair utilities—organized cleanly outside Programming Workspace.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <SearchIcon className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter developer tools…"
            className={`w-full pl-8 pr-3 py-2 text-xs ${UI_TOKENS.input}`}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {filtered.map((tool) => {
          const Icon = ACTION_ICONS[tool.icon];
          return (
            <button
              key={tool.id}
              type="button"
              onClick={() => onSelectTool(tool.id)}
              className={`text-left p-4 rounded-xl transition-colors cursor-pointer hover:border-teal-500/50 dark:hover:border-teal-500/40 flex flex-col gap-2 ${UI_TOKENS.surface}`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
                <Icon className={`${ICON_SIZES.sm} text-teal-600 dark:text-teal-400 shrink-0`} />
                <span>{tool.label}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-[#9ca3af] flex-1">
                {tool.description}
              </p>
              <div className="text-[11px] font-medium text-teal-600 dark:text-teal-400">
                {project ? 'Ready' : 'Requires active project'}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
