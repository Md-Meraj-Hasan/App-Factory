import React, { useMemo, useState } from 'react';
import { FACTORY_TOOLS, FactoryToolDefinition } from '../../data/toolsCatalog';
import { ACTION_ICONS } from '../../ui/iconRegistry';
import { ICON_SIZES, UI_TOKENS } from '../../ui/designTokens';

interface ToolsDirectoryViewProps {
  hasActiveProject: boolean;
  onLaunchTool: (tool: FactoryToolDefinition) => void;
}

export const ToolsDirectoryView: React.FC<ToolsDirectoryViewProps> = ({
  hasActiveProject,
  onLaunchTool,
}) => {
  const [query, setQuery] = useState('');
  const SearchIcon = ACTION_ICONS.search;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FACTORY_TOOLS;
    return FACTORY_TOOLS.filter(
      (t) =>
        t.label.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [query]);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#2a2f3b]">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-[#eceef2]">
            AI Tools
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#848d9e]">
            Every tool connects directly to an existing Nice App Factory workflow, analyzer, or file adapter.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <SearchIcon className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter tools…"
            className={`w-full pl-8 pr-3 py-2 text-xs ${UI_TOKENS.input}`}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {filtered.map((tool) => {
          const Icon = ACTION_ICONS[tool.icon];
          const needsProj = Boolean(tool.requiresProject && !hasActiveProject);
          return (
            <button
              key={tool.id}
              type="button"
              disabled={!tool.available}
              onClick={() => onLaunchTool(tool)}
              className={`text-left p-4 rounded-xl transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed hover:border-teal-500/50 dark:hover:border-teal-500/40 flex flex-col gap-2 ${UI_TOKENS.surface}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#eceef2]">
                  <Icon className={`${ICON_SIZES.sm} text-teal-600 dark:text-teal-400 shrink-0`} />
                  <span>{tool.label}</span>
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-[#9ca3af] flex-1">
                {tool.description}
              </p>
              <div className="text-[11px] text-slate-500 dark:text-[#848d9e] flex items-center gap-1.5">
                {!tool.available ? (
                  <span className={UI_TOKENS.stateWarning}>Unavailable</span>
                ) : needsProj ? (
                  <span>Opens project creator first</span>
                ) : (
                  <span className={UI_TOKENS.stateAccent}>Ready</span>
                )}
                {tool.availabilityNote && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate" title={tool.availabilityNote}>
                      {tool.availabilityNote}
                    </span>
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
