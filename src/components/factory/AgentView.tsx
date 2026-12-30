import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Download,
  ExternalLink,
  Github,
  Hammer,
  LayoutGrid,
  Loader2,
  LogOut,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { AndroidProject, CodeLanguage, EngineMode, ModuleId, PluginId } from '../../types/factory';
import { PLUGIN_CATALOG } from '../../data/plugins';
import {
  analyzeProjectSecurity,
  generateProjectFiles,
  runProjectQualityAudit,
} from '../../services/androidGenerator';
import { getApiJson, getApiUrl, postAiJson } from '../../services/aiClient';
import { AgentApiPayload } from '../../services/localAgentEngine';
import {
  getSavedEngineMode,
  runHybridAgentCommand,
  setSavedEngineMode,
} from '../../services/hybridRouter';
import { createMemoryEntry } from '../../services/multiAgentOrchestrator';
import {
  attachFileToTempSession,
  clearTempSessionAndVerify,
  createTempSessionId,
  markTempSessionForCleanupBeacon,
  revokeSessionObjectUrls,
  TempAttachmentItem,
  TempSessionClearReport,
} from '../../services/tempAttachmentService';
import { TempAttachmentsBar } from './TempAttachmentsBar';

interface AgentViewProps {
  activeProject: AndroidProject | null;
  onCreateProjectFromAgent: (project: AndroidProject) => void;
  onUpdateProjectFromAgent: (project: AndroidProject) => void;
  onNavigate: (module: ModuleId) => void;
  onExportAndroidZip: (project: AndroidProject) => void;
  onNotify: (msg: string) => void;
}

interface AgentLogItem {
  id: string;
  mode: 'create' | 'modify';
  source: 'cloud' | 'local';
  command: string;
  actionTaken: string;
  steps: string[];
  appName: string;
  packageName: string;
  screenCount: number;
  tableCount: number;
  fileCount: number;
  securityNote: string;
  timestamp: string;
}

function bumpPatch(versionName: string): string {
  const parts = versionName.split('.').map((n) => parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
    return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
  }
  return `${versionName}.1`;
}

interface CloudBuildRun {
  id: number;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  title: string;
  commitSha: string;
  artifacts: Array<{ id: number; name: string; sizeInBytes: number }>;
}

interface GithubAuthStatus {
  oauthConfigured: boolean;
  serverSecretConfigured: boolean;
  connected: boolean;
  user: { login: string; avatarUrl: string } | null;
  defaultRepo: string | null;
  callbackUrl?: string;
}

export const AgentView: React.FC<AgentViewProps> = ({
  activeProject,
  onCreateProjectFromAgent,
  onUpdateProjectFromAgent,
  onNavigate,
  onExportAndroidZip,
  onNotify,
}) => {
  const [command, setCommand] = useState('');
  const [mode, setMode] = useState<'create' | 'modify'>('create');
  const [language, setLanguage] = useState<CodeLanguage>('kotlin');
  const [engineMode, setEngineMode] = useState<EngineMode>(getSavedEngineMode);
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [logs, setLogs] = useState<AgentLogItem[]>([]);
  const [isTriggeringApk, setIsTriggeringApk] = useState(false);
  const [apkBuildNotice, setApkBuildNotice] = useState<string | null>(null);
  const [apkBuildError, setApkBuildError] = useState<string | null>(null);
  const [apkRuns, setApkRuns] = useState<CloudBuildRun[]>([]);
  const [pollingApk, setPollingApk] = useState(false);
  const [githubAuth, setGithubAuth] = useState<GithubAuthStatus>({
    oauthConfigured: false,
    serverSecretConfigured: false,
    connected: false,
    user: null,
    defaultRepo: null,
  });
  const [connectingGithub, setConnectingGithub] = useState(false);
  const [reportTab, setReportTab] = useState<'overview' | 'checks' | 'permissions' | 'limitations'>('overview');
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const [tempSessionId, setTempSessionId] = useState<string>(() => createTempSessionId('agent'));
  const [tempAttachments, setTempAttachments] = useState<TempAttachmentItem[]>([]);
  const [tempError, setTempError] = useState<string | null>(null);
  const [tempClearReport, setTempClearReport] = useState<TempSessionClearReport | null>(null);
  const tempAttachmentsRef = useRef<TempAttachmentItem[]>([]);
  const tempSessionIdRef = useRef<string>(tempSessionId);

  useEffect(() => {
    tempAttachmentsRef.current = tempAttachments;
  }, [tempAttachments]);

  useEffect(() => {
    tempSessionIdRef.current = tempSessionId;
  }, [tempSessionId]);

  useEffect(() => {
    const handleUnload = () => {
      if (tempAttachmentsRef.current.length > 0) {
        markTempSessionForCleanupBeacon(tempSessionIdRef.current);
      }
    };
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
      if (tempAttachmentsRef.current.length > 0) {
        const sid = tempSessionIdRef.current;
        const hadServer = tempAttachmentsRef.current.some((a) => a.storedServer);
        const hadNative = tempAttachmentsRef.current.some((a) => a.storedNative);
        void clearTempSessionAndVerify(sid, { hadServerFiles: hadServer, hadNativeFiles: hadNative });
      } else {
        revokeSessionObjectUrls(tempSessionIdRef.current);
      }
    };
  }, []);

  const handleAttachTempFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setTempError(null);
    setTempClearReport(null);
    const added: TempAttachmentItem[] = [];
    for (const file of Array.from(fileList)) {
      const res = await attachFileToTempSession(tempSessionId, file);
      if (res.ok) {
        added.push(res.item);
      } else {
        setTempError(res.error);
      }
    }
    if (added.length > 0) {
      setTempAttachments((prev) => [...prev, ...added]);
    }
  };

  const handleRemoveTempAttachment = (id: string) => {
    setTempAttachments((prev) => {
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

  const handleEndTempChatSession = async () => {
    const sid = tempSessionId;
    const hadServer = tempAttachments.some((a) => a.storedServer);
    const hadNative = tempAttachments.some((a) => a.storedNative);
    setTempError(null);
    const report = await clearTempSessionAndVerify(sid, {
      hadServerFiles: hadServer,
      hadNativeFiles: hadNative,
    });
    setTempClearReport(report);
    if (report.verified) {
      setTempAttachments([]);
      setTempSessionId(createTempSessionId('agent'));
      onNotify(report.message);
    } else {
      onNotify(report.message);
    }
  };

  const generatedBundle = useMemo(
    () => (activeProject ? generateProjectFiles(activeProject) : []),
    [activeProject]
  );
  const activeFileCount = generatedBundle.length;
  const qualityChecks = useMemo(
    () => (activeProject ? runProjectQualityAudit(activeProject, generatedBundle) : []),
    [activeProject, generatedBundle]
  );
  const checkCounts = useMemo(
    () => ({
      passed: qualityChecks.filter((c) => c.status === 'passed').length,
      pending: qualityChecks.filter((c) => c.status === 'pending').length,
      warning: qualityChecks.filter((c) => c.status === 'warning').length,
    }),
    [qualityChecks]
  );

  const stopPopupPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const refreshCloudBuildStatus = useCallback(async (repoOverride?: string | null) => {
    const query = repoOverride ? `?repo=${encodeURIComponent(repoOverride)}` : '';
    const res = await getApiJson<{ configured: boolean; repo?: string; runs: CloudBuildRun[] }>(
      `/api/cloud-build/status${query}`
    );
    if (res.ok && res.data.configured) {
      setApkRuns(res.data.runs || []);
      const hasActive = (res.data.runs || []).some((r) => r.status !== 'completed');
      setPollingApk(hasActive);
    }
  }, []);

  const refreshGithubAuthStatus = useCallback(async () => {
    const res = await getApiJson<GithubAuthStatus>('/api/auth/status');
    if (res.ok) {
      setGithubAuth(res.data);
      if (res.data.connected || res.data.serverSecretConfigured) {
        void refreshCloudBuildStatus(res.data.defaultRepo);
      }
    }
  }, [refreshCloudBuildStatus]);

  useEffect(() => {
    void refreshGithubAuthStatus();
  }, [refreshGithubAuthStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Strict exact same-origin check (never trust wildcard origins)
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setConnectingGithub(false);
        setApkBuildError(null);
        onNotify('GitHub account connected.');
        void refreshGithubAuthStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setConnectingGithub(false);
        setApkBuildError(event.data?.error || 'GitHub connection failed.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPolling();
    };
  }, [onNotify, refreshGithubAuthStatus]);

  useEffect(() => {
    if (!pollingApk) return;
    const timer = setInterval(() => {
      void refreshCloudBuildStatus(githubAuth.defaultRepo);
    }, 8000);
    return () => clearInterval(timer);
  }, [pollingApk, githubAuth.defaultRepo, refreshCloudBuildStatus]);

  const handleConnectGithub = async () => {
    setApkBuildError(null);
    setConnectingGithub(true);
    try {
      const res = await getApiJson<{ url: string }>('/api/auth/url');
      if (!res.ok) {
        setConnectingGithub(false);
        setApkBuildError(
          res.fallbackToLocal
            ? 'Open the web version of Nice App Factory to connect your GitHub account via OAuth.'
            : res.error
        );
        return;
      }

      const popup = window.open(res.data.url, 'github_oauth_popup', 'width=600,height=700');
      if (!popup) {
        setConnectingGithub(false);
        setApkBuildError('Popup was blocked. Please allow popups and click Connect GitHub again.');
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      pollTimerRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setConnectingGithub(false);
        void refreshGithubAuthStatus();
      }, 500);
    } catch (err) {
      setConnectingGithub(false);
      setApkBuildError(err instanceof Error ? err.message : 'Could not start GitHub connection.');
    }
  };

  const handleDisconnectGithub = async () => {
    const res = await postAiJson<{ ok: boolean }>('/api/auth/logout', {});
    if (res.ok) {
      setGithubAuth((prev) => ({ ...prev, connected: false, user: null, defaultRepo: null }));
      setApkRuns([]);
      setApkBuildNotice(null);
      setPollingApk(false);
      onNotify('Disconnected GitHub account.');
    } else if (!res.fallbackToLocal) {
      setApkBuildError(res.error);
    }
  };

  const handleBuildApk = async () => {
    if (!activeProject) return;
    setIsTriggeringApk(true);
    setApkBuildError(null);
    setApkBuildNotice(null);

    try {
      const files = generateProjectFiles(activeProject).map((f) => ({
        path: f.path,
        content: f.content,
      }));
      const slug =
        activeProject.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'android-app';

      const res = await postAiJson<{
        ok: boolean;
        repo: string;
        projectPath: string;
        actionsUrl: string;
      }>(
        '/api/cloud-build/start',
        {
          appName: activeProject.name,
          projectSlug: slug,
          targetSdk: activeProject.targetSdk,
          repo: githubAuth.defaultRepo || undefined,
          files,
        },
        90000
      );

      if (res.ok) {
        setGithubAuth((prev) => ({ ...prev, defaultRepo: res.data.repo }));
        setApkBuildNotice(
          `Pushed to ${res.data.repo} and started APK build on GitHub Actions. Download button will appear below when ready.`
        );
        setPollingApk(true);
        onNotify(`APK build started for ${activeProject.name}`);
        setTimeout(() => void refreshCloudBuildStatus(res.data.repo), 4000);
      } else if (res.fallbackToLocal) {
        setApkBuildError(
          'Open the web version of Nice App Factory and connect GitHub to build and download installable APKs automatically.'
        );
      } else {
        setApkBuildError(res.error);
      }
    } catch (err) {
      setApkBuildError(err instanceof Error ? err.message : 'Could not start APK build.');
    } finally {
      setIsTriggeringApk(false);
    }
  };

  const handleRunAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = command.trim();
    if (!text) return;

    const effectiveMode: 'create' | 'modify' =
      mode === 'modify' && activeProject ? 'modify' : 'create';

    setIsRunning(true);
    setErrorMsg(null);

    try {
      // Include active temporary text/log excerpts in-flight ONLY (never persisted in logs/history/memory)
      const tempContext = tempAttachments
        .filter((a) => a.textExcerpt)
        .map((a) => `\n[Temp Attachment: ${a.name}]\n${a.textExcerpt!.slice(0, 4000)}`)
        .join('\n');
      const commandWithTempContext = tempContext ? `${text}\n${tempContext}` : text;

      const hybrid = await runHybridAgentCommand({
        command: commandWithTempContext,
        mode: effectiveMode,
        language,
        activeProject: effectiveMode === 'modify' ? activeProject : null,
        engineMode,
      });

      const data: AgentApiPayload = hybrid.payload;
      const runSource: 'cloud' | 'local' = hybrid.runSource;
      if (hybrid.switchedOfflineReason) {
        onNotify(`Offline fallback: ${hybrid.switchedOfflineReason}`);
      }

      const spec = data.spec;
      const validPlugins = new Set(PLUGIN_CATALOG.map((p) => p.id));
      const sanitizedPlugins = (Array.isArray(spec.plugins) ? spec.plugins : []).filter(
        (p: string): p is PluginId => validPlugins.has(p as PluginId)
      );

      const screens = (Array.isArray(spec.screens) ? spec.screens : []).map((s: any, si: number) => ({
        id: `scr-${Date.now()}-${si}`,
        name: s.name || `Screen ${si + 1}`,
        layoutName: (s.layoutName || `activity_screen_${si + 1}`)
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_'),
        description: s.description || '',
        components: (Array.isArray(s.components) ? s.components : []).map((c: any, ci: number) => ({
          id: `cmp-${Date.now()}-${si}-${ci}`,
          type: [
            'toolbar',
            'text',
            'button',
            'input',
            'card',
            'image',
            'list',
            'tabs',
            'switch',
            'chip_group',
            'fab',
            'stat_row',
          ].includes(c.type)
            ? c.type
            : 'text',
          viewId: c.viewId || `view${si}_${ci}`,
          label: c.label || 'View',
          hint: c.hint || undefined,
          widthMode: c.widthMode === 'wrap_content' ? 'wrap_content' : 'match_parent',
          marginTopDp: ci === 0 ? 0 : 12,
          actionType: [
            'none',
            'navigate',
            'add_record',
            'toggle_theme',
            'filter',
            'share',
            'search',
            'open_plugin',
          ].includes(c.actionType)
            ? c.actionType
            : 'none',
          actionTarget: c.actionTarget || undefined,
        })),
      }));

      const tables = (Array.isArray(spec.tables) ? spec.tables : []).map((t: any, ti: number) => ({
        id: `tbl-${Date.now()}-${ti}`,
        name: t.name || `Entity${ti + 1}`,
        tableName: (t.tableName || `table_${ti + 1}`)
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_'),
        columns: (Array.isArray(t.columns) ? t.columns : []).map((c: any, ci: number) => ({
          id: `col-${Date.now()}-${ti}-${ci}`,
          name: c.name || `field${ci + 1}`,
          type: ['Int', 'Long', 'String', 'Boolean', 'Double'].includes(c.type) ? c.type : 'String',
          isPrimary: Boolean(c.isPrimary),
          nullable: Boolean(c.nullable),
        })),
      }));

      const workflows = (Array.isArray(spec.workflows) ? spec.workflows : []).map(
        (w: any, wi: number) => ({
          id: `wf-${Date.now()}-${wi}`,
          trigger: w.trigger || 'User action',
          action: w.action || 'Run native handler',
          targetScreen: w.targetScreen || screens[0]?.name || 'Main Screen',
          usesPlugin: w.usesPlugin || undefined,
        })
      );

      let resultProject: AndroidProject;

      if (effectiveMode === 'modify' && activeProject) {
        const nextVersionCode = activeProject.buildConfig.versionCode + 1;
        const nextVersionName = bumpPatch(activeProject.buildConfig.versionName);

        const shouldUpgradeToKotlin =
          !activeProject.importedFromGithub &&
          language === 'kotlin' &&
          activeProject.language === 'java' &&
          (spec.domainCategory === 'audio-editor' ||
            spec.domainCategory === 'music-player' ||
            sanitizedPlugins.includes('media3'));

        resultProject = {
          ...activeProject,
          language: shouldUpgradeToKotlin ? 'kotlin' : activeProject.language,
          name: spec.name || activeProject.name,
          packageName: spec.packageName || activeProject.packageName,
          summary: spec.summary || activeProject.summary,
          primaryColor: spec.primaryColor || activeProject.primaryColor,
          secondaryColor: spec.secondaryColor || activeProject.secondaryColor,
          navigationType: ['bottom_nav', 'tabs', 'single', 'drawer'].includes(
            spec.navigationType || ''
          )
            ? spec.navigationType
            : activeProject.navigationType || 'single',
          domainCategory: spec.domainCategory || activeProject.domainCategory,
          storageStrategy: spec.storageStrategy || activeProject.storageStrategy,
          deviceCompatibility: spec.deviceCompatibility || activeProject.deviceCompatibility,
          permissionNotes: Array.isArray(spec.permissionNotes)
            ? spec.permissionNotes
            : activeProject.permissionNotes || [],
          dependenciesRationale: Array.isArray(spec.dependenciesRationale)
            ? spec.dependenciesRationale
            : activeProject.dependenciesRationale || [],
          knownLimitations: Array.isArray(spec.knownLimitations)
            ? spec.knownLimitations
            : activeProject.knownLimitations || [],
          toolsIncluded: Array.isArray(spec.toolsIncluded)
            ? spec.toolsIncluded
            : activeProject.toolsIncluded || [],
          sampleItems: Array.isArray(spec.sampleItems)
            ? spec.sampleItems
            : activeProject.sampleItems || [],
          features: Array.isArray(spec.features) ? spec.features : activeProject.features,
          architectureNotes: Array.isArray(spec.architectureNotes)
            ? spec.architectureNotes
            : activeProject.architectureNotes,
          plugins: sanitizedPlugins,
          screens,
          tables,
          workflows,
          buildConfig: {
            ...activeProject.buildConfig,
            versionCode: nextVersionCode,
            versionName: nextVersionName,
          },
          revisions: [
            {
              id: `rev-${Date.now()}`,
              versionCode: activeProject.buildConfig.versionCode,
              versionName: activeProject.buildConfig.versionName,
              timestamp: new Date().toISOString(),
              prompt: text,
              summary: data.actionTaken || 'Updated app.',
              changedAreas: ['Screens', 'Code', 'Manifest'],
              snapshotSpec: {
                name: activeProject.name,
                packageName: activeProject.packageName,
                summary: activeProject.summary,
                primaryColor: activeProject.primaryColor,
                features: activeProject.features,
                plugins: activeProject.plugins,
                screens: activeProject.screens,
                tables: activeProject.tables,
                workflows: activeProject.workflows,
              },
            },
            ...(activeProject.revisions || []),
          ].slice(0, 20),
          memory: [
            createMemoryEntry(
              'feature',
              `Updated to v${nextVersionName}`,
              `${data.actionTaken || text}`,
              runSource === 'cloud' ? 'cloud' : 'local'
            ),
            ...(activeProject.memory || []),
          ].slice(0, 60),
          updatedAt: new Date().toISOString(),
        };

        onUpdateProjectFromAgent(resultProject);
        onNotify(`Updated ${resultProject.name} to v${nextVersionName}`);
      } else {
        const slug =
          (spec.name || 'custom-app')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '')
            .slice(0, 24) || 'customapp';

        resultProject = {
          id: `proj-${Date.now()}`,
          name: spec.name || 'Custom Android App',
          packageName: spec.packageName || `com.nicefactory.${slug}`,
          summary: spec.summary || text.slice(0, 140),
          language,
          minSdk: Number(spec.minSdk) || 24,
          targetSdk: Number(spec.targetSdk) || 35,
          primaryColor: spec.primaryColor || '#0D9488',
          secondaryColor: spec.secondaryColor || '#334155',
          navigationType: ['bottom_nav', 'tabs', 'single', 'drawer'].includes(
            spec.navigationType || ''
          )
            ? spec.navigationType
            : 'single',
          domainCategory: spec.domainCategory,
          storageStrategy: spec.storageStrategy,
          deviceCompatibility: spec.deviceCompatibility,
          permissionNotes: Array.isArray(spec.permissionNotes) ? spec.permissionNotes : [],
          dependenciesRationale: Array.isArray(spec.dependenciesRationale)
            ? spec.dependenciesRationale
            : [],
          knownLimitations: Array.isArray(spec.knownLimitations) ? spec.knownLimitations : [],
          toolsIncluded: Array.isArray(spec.toolsIncluded) ? spec.toolsIncluded : [],
          sampleItems: Array.isArray(spec.sampleItems) ? spec.sampleItems : [],
          planApproved: true,
          features: Array.isArray(spec.features) ? spec.features : [],
          architectureNotes: Array.isArray(spec.architectureNotes) ? spec.architectureNotes : [],
          plugins: sanitizedPlugins,
          screens,
          tables,
          workflows,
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
          revisions: [
            {
              id: `rev-${Date.now()}`,
              versionCode: 1,
              versionName: '1.0.0',
              timestamp: new Date().toISOString(),
              prompt: text,
              summary: data.actionTaken || 'Created new native Android project.',
              changedAreas: ['Screens', 'Code', 'Gradle', 'Manifest'],
              snapshotSpec: {
                name: spec.name || 'Custom Android App',
                packageName: spec.packageName || `com.nicefactory.${slug}`,
                summary: spec.summary || '',
                primaryColor: spec.primaryColor || '#0D9488',
                features: Array.isArray(spec.features) ? spec.features : [],
                plugins: sanitizedPlugins,
                screens: [],
                tables: [],
                workflows: [],
              },
            },
          ],
          memory: [
            createMemoryEntry(
              'architecture',
              `Created ${spec.name || 'Custom Android App'}`,
              `${data.actionTaken || text}`,
              runSource === 'cloud' ? 'cloud' : 'local'
            ),
          ],
          updatedAt: new Date().toISOString(),
        };

        const generatedFiles = generateProjectFiles(resultProject);
        resultProject.testChecklist = runProjectQualityAudit(resultProject, generatedFiles);
        onCreateProjectFromAgent(resultProject);
        onNotify(
          runSource === 'local'
            ? `Built ${resultProject.name} offline on-device`
            : `Built ${resultProject.name}`
        );
      }

      const generatedFiles = generateProjectFiles(resultProject);
      const findings = analyzeProjectSecurity(resultProject, generatedFiles);

      const logItem: AgentLogItem = {
        id: `log-${Date.now()}`,
        mode: effectiveMode,
        source: runSource,
        command: text,
        actionTaken: data.actionTaken || 'Generated Android project.',
        steps: Array.isArray(data.agentSteps) ? data.agentSteps : [],
        appName: resultProject.name,
        packageName: resultProject.packageName,
        screenCount: resultProject.screens.length,
        tableCount: resultProject.tables.length,
        fileCount: generatedFiles.length,
        securityNote: findings[0]?.title || 'Security scan passed.',
        timestamp: new Date().toISOString(),
      };

      setLogs((prev) => [logItem, ...prev]);
      setCommand('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not generate app.');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto">
      {/* Main Dashboard: 3 Independent Features */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setMode('create')}
          className={`text-left p-4 rounded-2xl border transition-colors cursor-pointer ${
            mode === 'create'
              ? 'bg-teal-500/10 border-teal-500/60'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-teal-500/40'
          }`}
        >
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-teal-600 dark:text-teal-400">
            01 · APK Creator
          </div>
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
            New APK
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Build a standalone native Android app from scratch.
          </p>
        </button>

        <button
          type="button"
          disabled={!activeProject}
          onClick={() => setMode('modify')}
          className={`text-left p-4 rounded-2xl border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
            mode === 'modify'
              ? 'bg-teal-500/10 border-teal-500/60'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-teal-500/40'
          }`}
        >
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-teal-600 dark:text-teal-400">
            02 · APK Updater
          </div>
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
            Update APK
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
            {activeProject ? `Modify ${activeProject.name}` : 'Select or create an app first.'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('workspace')}
          className="text-left p-4 rounded-2xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-500/60 transition-colors cursor-pointer"
        >
          <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
            03 · Offline &amp; Online AI
          </div>
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
            Programming Workspace
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Generate &amp; fix code only (no code runner). DS/ML offline + all fields online.
          </p>
        </button>
      </div>

      {/* Main Command Workspace */}
      <form
        onSubmit={handleRunAgent}
        className="flex flex-col gap-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setMode('create')}
              className={`min-h-[38px] px-3.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'create'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              New APK
            </button>
            <button
              type="button"
              disabled={!activeProject}
              onClick={() => setMode('modify')}
              className={`min-h-[38px] px-3.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                mode === 'modify'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {activeProject ? `Update ${activeProject.name}` : 'Update APK'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              {([
                { id: 'auto', label: 'Auto' },
                { id: 'offline', label: 'Offline' },
                { id: 'online_pro', label: 'Online Pro' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setEngineMode(opt.id);
                    setSavedEngineMode(opt.id);
                  }}
                  className={`min-h-[38px] px-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    engineMode === opt.id
                      ? 'bg-white dark:bg-slate-950 text-teal-600 dark:text-teal-400 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              {(['kotlin', 'java'] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLanguage(lang)}
                  className={`min-h-[38px] px-3.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    language === lang
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {lang === 'kotlin' ? 'Kotlin' : 'Java'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <textarea
          value={command}
          onChange={(e) => setCommand(e.target.value)}
          aria-label="App command"
          placeholder={
            mode === 'modify' && activeProject
              ? `Describe changes for ${activeProject.name}...`
              : 'Describe your Android app and list every feature you want...'
          }
          className="w-full min-h-[340px] sm:min-h-[380px] lg:min-h-[420px] px-4 py-4 text-[15px] leading-relaxed rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500 resize-y"
        />

        <TempAttachmentsBar
          attachments={tempAttachments}
          onAttachFiles={handleAttachTempFiles}
          onRemoveAttachment={handleRemoveTempAttachment}
          onEndSession={handleEndTempChatSession}
          clearReport={tempClearReport}
          isBusy={isRunning}
          errorMsg={tempError}
          endButtonLabel="End Chat & Clear Files"
        />

        {errorMsg && (
          <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs sm:text-sm text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={isRunning || !command.trim()}
            className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-500 active:scale-[0.99] rounded-xl transition-all disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {isRunning
              ? mode === 'modify'
                ? 'Updating App...'
                : 'Generating App...'
              : mode === 'modify'
                ? 'Apply Update'
                : 'Generate App'}
          </button>
        </div>
      </form>

      {/* Generated App Summary (hidden until an app exists) */}
      {activeProject && (
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                {activeProject.name}
              </h2>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums truncate">
                v{activeProject.buildConfig.versionName} · {activeProject.screens.length} screens ·{' '}
                {activeProject.tables.length} tables · {activeFileCount} files
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {githubAuth.connected || githubAuth.serverSecretConfigured ? (
                <button
                  type="button"
                  onClick={handleBuildApk}
                  disabled={isTriggeringApk}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-500 rounded-xl disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isTriggeringApk ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Hammer className="w-3.5 h-3.5" />
                  )}
                  {isTriggeringApk ? 'Building APK...' : 'Build APK'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConnectGithub}
                  disabled={connectingGithub}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-teal-600 hover:bg-slate-800 dark:hover:bg-teal-500 rounded-xl disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {connectingGithub ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Github className="w-3.5 h-3.5" />
                  )}
                  {connectingGithub ? 'Connecting...' : 'Connect GitHub'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onExportAndroidZip(activeProject)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Save ZIP
              </button>
              <button
                type="button"
                onClick={() => onNavigate('designer')}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Designer
              </button>
              <button
                type="button"
                onClick={() => onNavigate('code')}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                Code
              </button>
            </div>
          </div>

          {githubAuth.connected && githubAuth.user && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                GitHub · @{githubAuth.user.login}
                {githubAuth.defaultRepo ? ` · ${githubAuth.defaultRepo}` : ' · auto-creates repo on build'}
              </span>
              <button
                type="button"
                onClick={() => void handleDisconnectGithub()}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-500 whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                Disconnect
              </button>
            </div>
          )}

          {apkBuildNotice && (
            <div className="px-3.5 py-2.5 rounded-xl bg-teal-500/10 border border-teal-500/30 text-xs text-teal-800 dark:text-teal-200 flex items-center justify-between gap-2">
              <span>{apkBuildNotice}</span>
              <button
                type="button"
                onClick={() => void refreshCloudBuildStatus(githubAuth.defaultRepo)}
                className="underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Refresh
              </button>
            </div>
          )}

          {apkBuildError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{apkBuildError}</span>
            </div>
          )}

          {apkRuns.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              {apkRuns.slice(0, 3).map((run) => (
                <div
                  key={run.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {run.title}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 font-mono">
                      {' · '}
                      {run.status === 'completed' ? run.conclusion || 'done' : run.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {run.artifacts.map((art) => (
                      <a
                        key={art.id}
                        href={getApiUrl(
                          `/api/cloud-build/artifact/${art.id}${
                            githubAuth.defaultRepo
                              ? `?repo=${encodeURIComponent(githubAuth.defaultRepo)}`
                              : ''
                          }`
                        )}
                        download
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-medium whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        Download APK
                      </a>
                    ))}
                    <a
                      href={run.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Logs
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Delivery & Quality Report */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Delivery &amp; Quality Report
              </h3>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {checkCounts.passed} static passed · {checkCounts.pending} pending device/CI · {checkCounts.warning} notices
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800 pb-2">
              {(
                [
                  { id: 'overview', label: 'Overview' },
                  { id: 'checks', label: 'Tests & Audit' },
                  { id: 'permissions', label: 'Permissions & Deps' },
                  { id: 'limitations', label: 'Limitations' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setReportTab(tab.id)}
                  className={`min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    reportTab === tab.id
                      ? 'bg-slate-900 text-white dark:bg-teal-600'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {reportTab === 'overview' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600 dark:text-slate-300">
                <div className="space-y-1">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    Sections ({activeProject.screens.length})
                  </div>
                  <p>{activeProject.screens.map((s) => s.name).join(' · ')}</p>
                </div>
                <div className="space-y-1">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    Supported Android Versions
                  </div>
                  <p className="font-mono tabular-nums">
                    API {activeProject.minSdk}–{activeProject.targetSdk} (Android 7.0+)
                  </p>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    Storage Strategy (Internal / SD / SAF)
                  </div>
                  <p>
                    {activeProject.storageStrategy ||
                      'Room SQLite local database with Android Storage Access Framework (SAF) support where required.'}
                  </p>
                </div>
                {activeProject.deviceCompatibility && (
                  <div className="space-y-1 sm:col-span-2">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      Device Compatibility
                    </div>
                    <p>{activeProject.deviceCompatibility}</p>
                  </div>
                )}
                {activeProject.toolsIncluded && activeProject.toolsIncluded.length > 0 && (
                  <div className="space-y-1 sm:col-span-2">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      Included Tools
                    </div>
                    <p>{activeProject.toolsIncluded.join(' · ')}</p>
                  </div>
                )}
              </div>
            )}

            {reportTab === 'checks' && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {qualityChecks.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-start gap-2.5 text-xs">
                    {item.status === 'passed' ? (
                      <CheckCircle2 className="w-4 h-4 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                    ) : item.status === 'pending' ? (
                      <Clock className="w-4 h-4 text-slate-400 dark:text-slate-500 mt-0.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {item.check}
                        <span className="ml-2 font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          {item.status}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400">{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {reportTab === 'permissions' && (
              <div className="space-y-4 text-xs">
                <div className="space-y-1.5">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    Permissions &amp; Rationale
                  </div>
                  {activeProject.permissionNotes && activeProject.permissionNotes.length > 0 ? (
                    <ul className="space-y-1.5 text-slate-600 dark:text-slate-400">
                      {activeProject.permissionNotes.map((p, idx) => (
                        <li key={idx}>
                          <span className="font-mono text-slate-900 dark:text-slate-200">
                            {p.permission}
                          </span>
                          {p.maxApi ? ` (maxSdk ${p.maxApi})` : p.minApi ? ` (minSdk ${p.minApi})` : ''}
                          {' — '}
                          {p.reason}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-slate-600 dark:text-slate-400">
                      No broad storage permissions declared. Uses SAF / app-private storage.
                    </p>
                  )}
                </div>

                {activeProject.dependenciesRationale &&
                  activeProject.dependenciesRationale.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        Key Libraries
                      </div>
                      <ul className="space-y-1.5 text-slate-600 dark:text-slate-400">
                        {activeProject.dependenciesRationale.map((d, idx) => (
                          <li key={idx}>
                            <span className="font-mono text-slate-900 dark:text-slate-200">
                              {d.library}
                            </span>
                            {' — '}
                            {d.purpose}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>
            )}

            {reportTab === 'limitations' && (
              <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                {activeProject.knownLimitations && activeProject.knownLimitations.length > 0 ? (
                  <ul className="space-y-2">
                    {activeProject.knownLimitations.map((lim, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
                        <span>{lim}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    Physical device permissions, SD card access, and real-device performance must be
                    tested after installing the compiled APK.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Build Log (hidden when empty) */}
      {logs.length > 0 && (
        <section className="space-y-3">
          {logs.map((log) => (
            <div
              key={log.id}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-mono text-teal-600 dark:text-teal-400">
                    {log.mode === 'create' ? 'New App' : 'Updated'} ·{' '}
                    {log.source === 'local' ? 'On-Device' : 'AI'} · {log.packageName}
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {log.appName}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {log.actionTaken}
                  </p>
                </div>
                <div className="text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
                  {log.screenCount} screens · {log.fileCount} files
                </div>
              </div>

              <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                {log.steps.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                    <span>{step}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                <span>{log.securityNote}</span>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
};
