import React, { useMemo, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import { Download, FilePlus2, FolderOpen, Sparkles, WandSparkles, X } from 'lucide-react';
import { postAiJson } from '../../services/aiClient';

type WorkspaceFile = { path: string; content: string };
type Mode = 'offline' | 'online_pro';
type MobileBuilderSafPlugin = {
  pickSafFolder(): Promise<{ uri: string }>;
  readWorkspaceFilesFromSaf(options: { treeUri: string }): Promise<{ ok: boolean; files: WorkspaceFile[]; count: number; totalBytes: number }>;\n  saveWorkspaceFilesToSaf(options: { treeUri: string; projectName: string; files: WorkspaceFile[] }): Promise<{ ok: boolean; written: number; projectName: string }>;
};
const MobileBuilderSaf = registerPlugin<MobileBuilderSafPlugin>('MobileBuilder');

const OFFLINE_STARTERS: Array<{ id: string; title: string; description: string; path: string; code: string }> = [
  {
    id: 'eda', title: 'Data Science — Exploratory Data Analysis', description: 'Pandas summary, missing values, distributions and correlations.',
    path: 'analysis.py',
    code: `import pandas as pd
import matplotlib.pyplot as plt

# Change this to your dataset path.
df = pd.read_csv("data.csv")

print("Shape:", df.shape)
print("\\nData types:\\n", df.dtypes)
print("\\nMissing values:\\n", df.isna().sum().sort_values(ascending=False))
print("\\nSummary statistics:\\n", df.describe(include="all"))

numeric = df.select_dtypes(include="number")
if not numeric.empty:
    numeric.hist(figsize=(12, 8), bins=30)
    plt.tight_layout()
    plt.savefig("numeric_distributions.png", dpi=150)

print("\\nCorrelation:\\n", numeric.corr())
`
  },
  {
    id: 'clean', title: 'Data Cleaning Pipeline', description: 'Reusable missing-value, duplicate and type-cleaning starter.',
    path: 'data_cleaning.py',
    code: `import pandas as pd

def clean_dataset(input_path: str, output_path: str) -> pd.DataFrame:
    df = pd.read_csv(input_path)
    df = df.drop_duplicates().copy()

    # Normalize column names.
    df.columns = (
        df.columns.astype(str).str.strip().str.lower()
        .str.replace(r"\\s+", "_", regex=True)
    )

    # Example: fill numeric missing values with the median.
    for column in df.select_dtypes(include="number").columns:
        df[column] = df[column].fillna(df[column].median())

    df.to_csv(output_path, index=False)
    return df

if __name__ == "__main__":
    clean_dataset("data.csv", "cleaned_data.csv")
`
  },
  {
    id: 'ml', title: 'Machine Learning — Classification', description: 'Scikit-learn pipeline with preprocessing, train/test split and metrics.',
    path: 'train_classifier.py',
    code: `import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.metrics import classification_report
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.ensemble import RandomForestClassifier

DATA_PATH = "data.csv"
TARGET = "target"  # Replace with your label column.

df = pd.read_csv(DATA_PATH).dropna(subset=[TARGET])
X = df.drop(columns=[TARGET])
y = df[TARGET]

numeric = X.select_dtypes(include="number").columns
categorical = X.select_dtypes(exclude="number").columns

preprocess = ColumnTransformer([
    ("numeric", Pipeline([
        ("imputer", SimpleImputer(strategy="median")),
        ("scale", StandardScaler()),
    ]), numeric),
    ("categorical", Pipeline([
        ("imputer", SimpleImputer(strategy="most_frequent")),
        ("onehot", OneHotEncoder(handle_unknown="ignore")),
    ]), categorical),
])

model = Pipeline([
    ("preprocess", preprocess),
    ("classifier", RandomForestClassifier(random_state=42)),
])

X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.2, random_state=42, stratify=y
)
model.fit(X_train, y_train)
print(classification_report(y_test, model.predict(X_test)))
`
  },
  {
    id: 'reg', title: 'Machine Learning — Regression', description: 'Baseline regression pipeline with numeric preprocessing and evaluation.',
    path: 'train_regressor.py',
    code: `import pandas as pd
from sklearn.impute import SimpleImputer
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.ensemble import RandomForestRegressor

df = pd.read_csv("data.csv")
target = "target"  # Replace with your numeric target column.
df = df.dropna(subset=[target])
X = pd.get_dummies(df.drop(columns=[target]), dummy_na=True)
y = df[target]

X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.2, random_state=42
)
model = make_pipeline(
    SimpleImputer(strategy="median"),
    RandomForestRegressor(random_state=42)
)
model.fit(X_train, y_train)
predictions = model.predict(X_test)
print("MAE:", mean_absolute_error(y_test, predictions))
print("RMSE:", mean_squared_error(y_test, predictions) ** 0.5)
print("R2:", r2_score(y_test, predictions))
`
  }
];

function offlineAssist(prompt: string, files: WorkspaceFile[]): { summary: string; files: WorkspaceFile[] } {
  const q = prompt.toLowerCase();
  const active = files[0];
  if (!active) return { summary: 'Offline starter library is available. Choose a Data Science or Machine Learning starter to begin.', files };
  let content = active.content;
  const notes: string[] = [];
  if (q.includes('indent') || q.includes('format')) {
    content = content.split('\n').map(line => line.replace(/[ \\t]+$/, '')).join('\n');
    notes.push('Removed trailing whitespace. This is a safe text cleanup, not a full Python formatter.');
  }
  if (q.includes('print') && (q.includes('debug') || q.includes('inspect'))) {
    const marker = 'print("Shape:", df.shape)';
    if (content.includes(marker) && !content.includes('print(df.head())')) {
      content = content.replace(marker, marker + '\nprint(df.head())');
      notes.push('Added a DataFrame preview after the shape report.');
    }
  }
  if (q.includes('missing') && q.includes('value') && !content.includes('isna().sum()')) {
    content += '\n\n# Missing-value report\nprint(df.isna().sum())\n';
    notes.push('Added a missing-value report.');
  }
  if (!notes.length) {
    return { summary: 'Offline mode provides Data Science/ML starter code and a few safe, deterministic source edits. General natural-language AI generation and advanced debugging require Online mode; a downloadable on-device language model is not integrated yet.', files };
  }
  return { summary: notes.join(' '), files: [{ ...active, content }, ...files.slice(1)] };
}

export const CodeWorkspaceView: React.FC<{ onNotify: (message: string) => void }> = ({ onNotify }) => {
  const [mode, setMode] = useState<Mode>('offline');
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [selected, setSelected] = useState('');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [projectName, setProjectName] = useState('My Coding Project');
  const active = files.find(file => file.path === selected) || files[0] || null;

  const setActiveContent = (content: string) => {
    if (!active) return;
    setFiles(current => current.map(file => file.path === active.path ? { ...file, content } : file));
  };

  const openFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files || []);
    const loaded = await Promise.all(picked.map(async file => ({ path: file.webkitRelativePath || file.name, content: await file.text() })));
    setFiles(current => [...current, ...loaded.filter(file => !current.some(old => old.path === file.path))]);
    if (loaded[0]) setSelected(loaded[0].path);
    event.target.value = '';
  };

  const useStarter = (id: string) => {
    const starter = OFFLINE_STARTERS.find(item => item.id === id);
    if (!starter) return;
    setFiles(current => {
      const next = [...current.filter(file => file.path !== starter.path), { path: starter.path, content: starter.code }];
      setSelected(starter.path);
      return next;
    });
    setResult('Starter source created locally. Edit it and save/export the file when ready.');
  };

  const runAssistant = async () => {
    if (!prompt.trim()) { onNotify('Pehle apni coding requirement ya issue likhiye.'); return; }
    setBusy(true);
    setResult('');
    try {
      if (mode === 'offline') {
        const response = offlineAssist(prompt, files);
        setFiles(response.files);
        setResult(response.summary);
        return;
      }
      const response = await postAiJson<{ summary: string; files: WorkspaceFile[]; notes?: string[] }>('/api/ai/code-workspace', {
        prompt: prompt.trim(), projectName, files,
      });
      if (!response.ok) {
        throw new Error(response.fallbackToLocal ? 'Online AI is unavailable. Switch to Offline mode for the local starter library and safe edits.' : response.error);
      }
      if (!Array.isArray(response.data.files)) throw new Error('AI response did not contain a valid files array.');
      setFiles(response.data.files.map(file => ({ path: String(file.path), content: String(file.content) })));
      setSelected(response.data.files[0]?.path || '');
      setResult(response.data.summary || 'Code response received.');
    } catch (error) {
      setResult(error instanceof Error ? error.message : 'Assistant request failed.');
    } finally {
      setBusy(false);
    }
  };

  const downloadFile = (file: WorkspaceFile) => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = file.path.split('/').pop() || 'source.txt';
    document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  };

  const downloadProject = () => {
    files.forEach(downloadFile);
    onNotify('Browser download started for the workspace files. Save them into your project folder.');
  };


  const openProjectFromPhone = async () => {
    try {
      const picked = await MobileBuilderSaf.pickSafFolder();
      if (!picked?.uri) return;
      const loaded = await MobileBuilderSaf.readWorkspaceFilesFromSaf({ treeUri: picked.uri });
      if (!loaded.files?.length) {
        onNotify('Selected folder mein supported text/code files nahi mili. Project root folder select kijiye.');
        return;
      }
      setFiles(loaded.files);
      setSelected(loaded.files[0].path);
      setResult(`Opened ${loaded.count} project file(s) from selected storage folder. Files are ready for review and code assistance.`);
      onNotify(`Opened ${loaded.count} source file(s) from phone / SD card.`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Could not open project folder.');
    }
  };

  const saveProjectToPhone = async () => {
    if (!files.length) { onNotify('Save karne ke liye pehle project files add kijiye.'); return; }
    if (!/^[a-z0-9][a-z0-9 -]{0,48}$/i.test(projectName.trim())) {
      onNotify('Project name mein simple letters, numbers, spaces aur hyphen use kijiye.');
      return;
    }
    try {
      const picked = await MobileBuilderSaf.pickSafFolder();
      if (!picked?.uri) return;
      const saved = await MobileBuilderSaf.saveWorkspaceFilesToSaf({
        treeUri: picked.uri, projectName: projectName.trim(), files
      });
      onNotify(`Saved ${saved.written} file(s) in ${saved.projectName}.`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Could not save project to selected folder.');
    }
  };

  const starters = useMemo(() => OFFLINE_STARTERS, []);

  return <div className="space-y-4">
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-lg font-semibold">Programming Workspace</h2><p className="text-xs text-slate-500 dark:text-slate-400">Generate, review and fix source code. No code execution or terminal.</p></div>
        <div className="flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
          <button onClick={() => setMode('offline')} className={`px-3 py-2 text-xs rounded-md ${mode === 'offline' ? 'bg-white dark:bg-slate-950 shadow text-teal-600' : 'text-slate-500'}`}>Offline</button>
          <button onClick={() => setMode('online_pro')} className={`px-3 py-2 text-xs rounded-md ${mode === 'online_pro' ? 'bg-white dark:bg-slate-950 shadow text-teal-600' : 'text-slate-500'}`}>Online AI</button>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input value={projectName} onChange={e => setProjectName(e.target.value)} placeholder="Project name" className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-2 text-sm" />
        <button type="button" onClick={openProjectFromPhone} className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-sm"><FolderOpen className="w-4 h-4"/> Open project from phone / SD</button><label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3 py-2 text-sm cursor-pointer"><FolderOpen className="w-4 h-4"/> Open source files <input type="file" multiple onChange={openFiles} className="hidden"/></label>
      </div>
      {mode === 'offline' ? <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-3 text-xs text-amber-700 dark:text-amber-300">Offline helper: Data Science/ML starter code and limited safe source edits. Full local AI model is not integrated yet.</div> : <div className="rounded-xl bg-teal-500/10 border border-teal-500/20 p-3 text-xs text-teal-700 dark:text-teal-300">Online AI: generate and repair code across programming languages using the connected AI backend.</div>}
      <div className="space-y-2"><label className="text-xs font-semibold">Requirement / Error / Requested change</label><textarea value={prompt} onChange={e => setPrompt(e.target.value)} rows={3} placeholder={mode === 'offline' ? 'e.g. Create a Pandas data cleaning starter, add missing-value report...' : 'e.g. Build a complete FastAPI service, fix this traceback, refactor these files...'} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono"/></div>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || !prompt.trim()} onClick={runAssistant} className="inline-flex items-center gap-2 rounded-lg bg-teal-600 hover:bg-teal-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><WandSparkles className="w-4 h-4"/>{busy ? 'Working…' : mode === 'offline' ? 'Use Offline Helper' : 'Generate / Fix Code'}</button>
        <button onClick={() => { setFiles([]); setSelected(''); setResult(''); }} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm"><X className="w-4 h-4"/> Clear workspace</button>
      </div>
      {result && <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-sm whitespace-pre-wrap">{result}</div>}
    </section>
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 p-3"><div className="text-sm font-semibold">Project Files ({files.length})</div><button disabled={!files.length} onClick={saveProjectToPhone} className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-3 py-2 text-xs text-white disabled:opacity-40"><FolderOpen className="w-4 h-4"/> Save to phone / SD card</button><button disabled={!files.length} onClick={downloadProject} className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-xs text-white disabled:opacity-40"><Download className="w-4 h-4"/> Export files</button></div>
      <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] min-h-[420px]">
        <aside className="border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 p-2 space-y-1">{files.map(file => <button key={file.path} onClick={() => setSelected(file.path)} className={`w-full text-left rounded-md px-2 py-2 text-xs truncate ${active?.path === file.path ? 'bg-teal-500/10 text-teal-600' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{file.path}</button>)}{!files.length && <p className="p-2 text-xs text-slate-500">Open source files or choose an offline starter.</p>}</aside>
        <div className="min-w-0 flex flex-col">{active ? <><div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-3 py-2"><span className="text-xs font-mono truncate">{active.path}</span><button onClick={() => downloadFile(active)} className="text-xs text-teal-600 inline-flex items-center gap-1"><Download className="w-3.5 h-3.5"/> Save file</button></div><textarea value={active.content} onChange={e => setActiveContent(e.target.value)} spellCheck={false} className="w-full min-h-[420px] resize-y bg-slate-50 dark:bg-[#080D1A] p-3 font-mono text-xs leading-6 outline-none"/></> : <div className="p-8 text-center text-sm text-slate-500">Choose a starter or open source files to begin.</div>}</div>
      </div>
    </section>
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"><h3 className="text-sm font-semibold mb-3">Offline Data Science & Machine Learning Starters</h3><div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{starters.map(item => <button key={item.id} onClick={() => useStarter(item.id)} className="text-left rounded-lg border border-slate-200 dark:border-slate-700 p-3 hover:border-teal-500"><div className="text-sm font-medium">{item.title}</div><p className="mt-1 text-xs text-slate-500">{item.description}</p></button>)}</div></section>
  </div>;
};
