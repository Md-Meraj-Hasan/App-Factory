import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { AndroidProject, DbColumn, DbTable } from '../../types/factory';
import { generateProjectFiles } from '../../services/androidGenerator';

interface DatabaseViewProps {
  project: AndroidProject;
  onUpdateProject: (updated: AndroidProject) => void;
  onNotify: (msg: string) => void;
}

export const DatabaseView: React.FC<DatabaseViewProps> = ({
  project,
  onUpdateProject,
  onNotify,
}) => {
  const [selectedTableId, setSelectedTableId] = useState(project.tables[0]?.id || '');
  const [newTableName, setNewTableName] = useState('');
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<DbColumn['type']>('String');

  const activeTable = project.tables.find((t) => t.id === selectedTableId) || project.tables[0];
  const hasRoom = project.plugins.includes('room');

  const generatedEntityCode = useMemo(() => {
    if (!activeTable) return '';
    const files = generateProjectFiles({
      ...project,
      plugins: hasRoom ? project.plugins : [...project.plugins, 'room'],
    });
    return files.find((f) => f.path.endsWith(`/${activeTable.name}.kt`))?.content || '';
  }, [project, activeTable, hasRoom]);

  const handleEnableRoom = () => {
    if (!hasRoom) {
      onUpdateProject({
        ...project,
        plugins: [...project.plugins, 'room'],
        updatedAt: new Date().toISOString(),
      });
      onNotify('Enabled Room SQLite plugin in Gradle dependencies.');
    }
  };

  const handleAddTable = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newTableName.trim().replace(/[^a-zA-Z0-9]/g, '');
    if (!raw) return;
    const entityName = raw.charAt(0).toUpperCase() + raw.slice(1);
    const tableName = entityName.replace(/([A-Z])/g, '_$1').toLowerCase().replace(/^_/, '') + 's';
    const nextTable: DbTable = {
      id: `tbl-${Date.now()}`,
      name: entityName,
      tableName,
      columns: [
        { id: `c-${Date.now()}`, name: 'id', type: 'Long', isPrimary: true, nullable: false },
        { id: `c-${Date.now() + 1}`, name: 'name', type: 'String', isPrimary: false, nullable: false },
      ],
    };
    onUpdateProject({
      ...project,
      plugins: hasRoom ? project.plugins : [...project.plugins, 'room'],
      tables: [...project.tables, nextTable],
      updatedAt: new Date().toISOString(),
    });
    setSelectedTableId(nextTable.id);
    setNewTableName('');
    onNotify(`Created Room entity ${entityName}.kt & DAO.`);
  };

  const handleDeleteTable = (id: string) => {
    const rest = project.tables.filter((t) => t.id !== id);
    onUpdateProject({ ...project, tables: rest, updatedAt: new Date().toISOString() });
    setSelectedTableId(rest[0]?.id || '');
  };

  const handleAddColumn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTable || !newColName.trim()) return;
    const col: DbColumn = {
      id: `col-${Date.now()}`,
      name: newColName.trim().replace(/[^a-zA-Z0-9_]/g, ''),
      type: newColType,
      isPrimary: false,
      nullable: false,
    };
    onUpdateProject({
      ...project,
      tables: project.tables.map((t) =>
        t.id === activeTable.id ? { ...t, columns: [...t.columns, col] } : t
      ),
      updatedAt: new Date().toISOString(),
    });
    setNewColName('');
  };

  const handleToggleNullable = (colId: string) => {
    if (!activeTable) return;
    onUpdateProject({
      ...project,
      tables: project.tables.map((t) =>
        t.id === activeTable.id
          ? {
              ...t,
              columns: t.columns.map((c) =>
                c.id === colId && !c.isPrimary ? { ...c, nullable: !c.nullable } : c
              ),
            }
          : t
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDeleteColumn = (colId: string) => {
    if (!activeTable) return;
    onUpdateProject({
      ...project,
      tables: project.tables.map((t) =>
        t.id === activeTable.id
          ? { ...t, columns: t.columns.filter((c) => c.id !== colId) }
          : t
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Database Studio (SQLite / Room)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Schema changes generate live Kotlin <code className="font-mono">@Entity</code>, <code className="font-mono">@Dao</code>, and <code className="font-mono">AppDatabase.kt</code> files.
          </p>
        </div>
        {!hasRoom && (
          <button
            type="button"
            onClick={handleEnableRoom}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            Enable Room Plugin
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Table List */}
        <div className="lg:col-span-3 space-y-4">
          <form onSubmit={handleAddTable} className="flex gap-2">
            <input
              type="text"
              value={newTableName}
              onChange={(e) => setNewTableName(e.target.value)}
              placeholder="New Entity (e.g. Album)"
              className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!newTableName.trim()}
              className="px-3 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-teal-600 rounded-lg disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
            {project.tables.map((t) => {
              const selected = activeTable?.id === t.id;
              return (
                <div
                  key={t.id}
                  onClick={() => setSelectedTableId(t.id)}
                  className={`flex items-center justify-between px-3.5 py-3 text-sm cursor-pointer transition-colors ${
                    selected
                      ? 'bg-teal-500/10 text-teal-700 dark:text-teal-300'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div>
                    <div className="font-medium text-xs">{t.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{t.tableName}</div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteTable(t.id);
                    }}
                    title="Delete table"
                    className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
            {project.tables.length === 0 && (
              <div className="p-4 text-xs text-slate-400 text-center">
                No tables yet. Add an entity above.
              </div>
            )}
          </div>
        </div>

        {/* Columns Editor */}
        <div className="lg:col-span-5 space-y-4">
          {activeTable ? (
            <>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activeTable.name}
                  </span>
                  <span className="text-xs font-mono text-slate-400 tabular-nums">
                    {activeTable.columns.length} columns
                  </span>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2 px-4 font-medium">Column</th>
                      <th className="py-2 px-3 font-medium">Type</th>
                      <th className="py-2 px-3 font-medium">Null</th>
                      <th className="py-2 px-3 font-medium text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {activeTable.columns.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200">
                          {c.name}
                          {c.isPrimary && (
                            <span className="ml-2 text-[10px] text-teal-600 dark:text-teal-400 font-sans">
                              PK
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                          {c.type}
                        </td>
                        <td className="py-2.5 px-3">
                          {!c.isPrimary ? (
                            <button
                              type="button"
                              onClick={() => handleToggleNullable(c.id)}
                              className="text-slate-600 dark:text-slate-300 underline cursor-pointer"
                            >
                              {c.nullable ? 'yes' : 'no'}
                            </button>
                          ) : (
                            <span className="text-slate-400">no</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {!c.isPrimary && (
                            <button
                              type="button"
                              onClick={() => handleDeleteColumn(c.id)}
                              className="text-slate-400 hover:text-rose-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={handleAddColumn}
                className="flex flex-wrap gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              >
                <input
                  type="text"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder="columnName"
                  className="flex-1 min-w-[120px] px-2.5 py-1.5 font-mono text-xs rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                />
                <select
                  value={newColType}
                  onChange={(e) => setNewColType(e.target.value as DbColumn['type'])}
                  className="px-2.5 py-1.5 font-mono text-xs rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="String">String</option>
                  <option value="Int">Int</option>
                  <option value="Long">Long</option>
                  <option value="Boolean">Boolean</option>
                  <option value="Double">Double</option>
                </select>
                <button
                  type="submit"
                  disabled={!newColName.trim()}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-teal-600 hover:bg-teal-500 rounded-md disabled:opacity-40 cursor-pointer"
                >
                  Add Column
                </button>
              </form>
            </>
          ) : (
            <div className="p-6 text-sm text-slate-500 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900">
              Select or create a table to edit columns.
            </div>
          )}
        </div>

        {/* Live Generated Kotlin Entity Preview */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
              {activeTable ? `${activeTable.name}.kt` : 'Entity.kt'}
            </span>
            <span className="text-xs text-teal-600 dark:text-teal-400">Room Entity</span>
          </div>
          <pre className="p-4 font-mono text-xs leading-relaxed overflow-auto max-h-[380px] bg-slate-50 dark:bg-[#080D1A] text-slate-800 dark:text-slate-200">
            <code>{generatedEntityCode || '// Add a table to preview Kotlin Room code.'}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
