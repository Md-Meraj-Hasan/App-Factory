export type ModuleId =
  | 'agent'
  | 'workspace'
  | 'architect'
  | 'changes'
  | 'designer'
  | 'code'
  | 'database'
  | 'logic'
  | 'build'
  | 'repair'
  | 'tools'
  | 'engine'
  | 'security'
  | 'projects'
  | 'settings';

export type EngineMode = 'auto' | 'offline' | 'online_pro';

export type AgentRoleId =
  | 'orchestrator'
  | 'architect'
  | 'developer'
  | 'uiux'
  | 'database'
  | 'api'
  | 'security'
  | 'testing'
  | 'debug'
  | 'performance';

export interface AgentReportItem {
  roleId: AgentRoleId;
  name: string;
  responsibility: string;
  status: 'passed' | 'warning' | 'pending';
  summary: string;
  findings: string[];
  targetModule?: ModuleId;
}

export type HonestFeatureStatus = 'IMPLEMENTED' | 'TESTED' | 'PASSED' | 'FAILED' | 'NOT TESTED';

export interface FeatureVerificationItem {
  id: string;
  area: string;
  feature: string;
  status: HonestFeatureStatus;
  backingFile?: string;
  evidence: string;
  nextStep: string;
}

export type QualityGateId =
  | 'requirements_understood'
  | 'architecture_completed'
  | 'ui_implemented'
  | 'business_logic_implemented'
  | 'native_integration_verified'
  | 'storage_verified'
  | 'security_checks_completed'
  | 'unit_tests_passed'
  | 'integration_tests_status'
  | 'apk_build_successful'
  | 'apk_artifact_verified'
  | 'device_testing_status';

export type QualityGateStatus = 'VERIFIED' | 'PASSED' | 'IMPLEMENTED' | 'FAILED' | 'NOT VERIFIED' | 'UNAVAILABLE';

export interface QualityGateItem {
  id: QualityGateId;
  label: string;
  status: QualityGateStatus;
  evidence: string;
  blockers: string[];
}

export interface RequirementPlanItem {
  id: string;
  category: 'feature' | 'screen' | 'storage' | 'permission' | 'database' | 'plugin';
  requirement: string;
  status: 'mapped' | 'partial' | 'missing';
  backingFile?: string;
  note: string;
}

export interface AntiFakeViolation {
  rule:
    | 'snackbar-only-button'
    | 'empty-click-listener'
    | 'hardcoded-storage-path'
    | 'todo-stub'
    | 'fake-progress'
    | 'fake-sample-records';
  severity: 'error' | 'warning';
  filePath: string;
  line?: number;
  message: string;
}

export interface MemoryEntry {
  id: string;
  category: 'architecture' | 'feature' | 'bugfix' | 'decision' | 'note';
  title: string;
  detail: string;
  source: 'cloud' | 'local' | 'user' | 'orchestrator';
  timestamp: string;
}

export type CodeLanguage = 'kotlin' | 'java';

export type ComponentType =
  | 'toolbar'
  | 'text'
  | 'button'
  | 'input'
  | 'card'
  | 'image'
  | 'list'
  | 'tabs'
  | 'switch'
  | 'chip_group'
  | 'fab'
  | 'stat_row';

export type ComponentAction =
  | 'none'
  | 'navigate'
  | 'add_record'
  | 'toggle_theme'
  | 'filter'
  | 'share'
  | 'search'
  | 'open_plugin';

export type PluginId =
  | 'media3'
  | 'camerax'
  | 'gps'
  | 'bluetooth'
  | 'room'
  | 'notifications'
  | 'biometrics'
  | 'sensors';

export interface UiComponent {
  id: string;
  type: ComponentType;
  viewId: string;
  label: string;
  hint?: string;
  widthMode: 'match_parent' | 'wrap_content';
  marginTopDp?: number;
  textSizeSp?: number;
  actionType?: ComponentAction;
  actionTarget?: string;
}

export interface ScreenSpec {
  id: string;
  name: string;
  layoutName: string;
  description: string;
  components: UiComponent[];
}

export interface DbColumn {
  id: string;
  name: string;
  type: 'Int' | 'Long' | 'String' | 'Boolean' | 'Double';
  isPrimary: boolean;
  nullable: boolean;
}

export interface DbTable {
  id: string;
  name: string;
  tableName: string;
  columns: DbColumn[];
}

export interface WorkflowRule {
  id: string;
  trigger: string;
  action: string;
  targetScreen: string;
  usesPlugin?: string;
}

export interface FileSnapshot {
  id: string;
  timestamp: string;
  filePath: string;
  reason: string;
  previousContent: string;
  newContent: string;
}

export interface BuildConfig {
  variant: 'debug' | 'release';
  offlineCache: boolean;
  ramProfile: 'low-ram' | 'balanced' | 'performance';
  minifyEnabled: boolean;
  versionCode: number;
  versionName: string;
  ndkEnabled: boolean;
  keystoreAlias: string;
  artifactType?: 'apk_debug' | 'apk_release' | 'aab';
}

export interface RevisionEntry {
  id: string;
  versionCode: number;
  versionName: string;
  timestamp: string;
  prompt: string;
  summary: string;
  changedAreas: string[];
  snapshotSpec: {
    name: string;
    packageName: string;
    summary: string;
    primaryColor: string;
    features: string[];
    plugins: PluginId[];
    screens: ScreenSpec[];
    tables: DbTable[];
    workflows: WorkflowRule[];
  };
}

export interface PermissionNote {
  permission: string;
  reason: string;
  minApi?: number;
  maxApi?: number;
}

export interface DependencyRationale {
  library: string;
  purpose: string;
}

export interface QualityCheckItem {
  id: string;
  area: string;
  check: string;
  status: 'passed' | 'pending' | 'warning';
  detail: string;
}

export interface AndroidProject {
  id: string;
  name: string;
  packageName: string;
  summary: string;
  language: CodeLanguage;
  minSdk: number;
  targetSdk: number;
  primaryColor: string;
  secondaryColor?: string;
  navigationType?: 'bottom_nav' | 'tabs' | 'single' | 'drawer';
  domainCategory?: string;
  storageStrategy?: string;
  deviceCompatibility?: string;
  permissionNotes?: PermissionNote[];
  dependenciesRationale?: DependencyRationale[];
  knownLimitations?: string[];
  testChecklist?: QualityCheckItem[];
  toolsIncluded?: string[];
  sampleItems?: string[];
  planApproved: boolean;
  features: string[];
  architectureNotes: string[];
  plugins: PluginId[];
  screens: ScreenSpec[];
  tables: DbTable[];
  workflows: WorkflowRule[];
  buildConfig: BuildConfig;
  fileOverrides: Record<string, string>;
  snapshots: FileSnapshot[];
  revisions: RevisionEntry[];
  memory?: MemoryEntry[];
  description?: string;
  instructions?: string;
  archived?: boolean;
  githubRepo?: string;
  importedFromGithub?: {
    repo: string;
    branch: string;
    subPath?: string;
    importedAt: string;
    fileCount: number;
  };
  updatedAt: string;
}

export interface GeneratedFile {
  path: string;
  language: 'kotlin' | 'java' | 'xml' | 'gradle' | 'yaml' | 'markdown' | 'properties' | 'proguard';
  content: string;
  modified?: boolean;
}

export interface PluginDefinition {
  id: PluginId;
  name: string;
  category: string;
  description: string;
  gradleDeps: string[];
  permissions: string[];
  license: string;
  riskLevel: 'low' | 'medium' | 'high';
}

export interface RepairProposal {
  errorCategory: string;
  rootCause: string;
  impactCheck: string;
  recommendedSteps: string[];
  targetFile: string;
  patchedContent: string;
  patchSummary: string;
  verifyCommand: string;
}
