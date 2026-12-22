import { ModuleId } from '../types/factory';
import { ActionIconName } from '../ui/iconRegistry';
import { ChatAiMode } from '../services/chatStore';

export type FactoryToolId =
  | 'create-app'
  | 'modify-app'
  | 'programming-assistant'
  | 'fix-errors'
  | 'build-apk'
  | 'analyze-logs'
  | 'github-explorer'
  | 'file-reader'
  | 'file-editor'
  | 'image-understanding'
  | 'document-analysis'
  | 'project-analysis'
  | 'ui-designer'
  | 'code-generator'
  | 'dependency-analyzer'
  | 'manifest-analyzer'
  | 'apk-diagnostics';

export interface FactoryToolDefinition {
  id: FactoryToolId;
  label: string;
  description: string;
  icon: ActionIconName;
  available: boolean;
  availabilityNote?: string;
  action: 'chat-prompt' | 'navigate' | 'open-file' | 'attach-image' | 'attach-doc' | 'run-analysis' | 'github-panel';
  targetModule?: ModuleId;
  chatMode?: ChatAiMode;
  promptPlaceholder?: string;
  requiresProject?: boolean;
}

/**
 * All 17 tools mapped honestly to real Nice App Factory workflows and services.
 */
export const FACTORY_TOOLS: FactoryToolDefinition[] = [
  {
    id: 'create-app',
    label: 'Create Android App',
    description: 'Generate a full native Kotlin or Java Android project from a prompt.',
    icon: 'android',
    available: true,
    action: 'chat-prompt',
    chatMode: 'apk',
    promptPlaceholder: 'Describe the Android app you want to create…',
  },
  {
    id: 'modify-app',
    label: 'Modify Existing App',
    description: 'Update screens, features, database tables, or logic in the active project.',
    icon: 'edit',
    available: true,
    action: 'chat-prompt',
    chatMode: 'apk',
    requiresProject: true,
    promptPlaceholder: 'Describe the changes to apply to the active app…',
  },
  {
    id: 'programming-assistant',
    label: 'Programming Assistant',
    description: 'Open the full multi-file workspace with syntax highlighting & AI help.',
    icon: 'codeFile',
    available: true,
    action: 'navigate',
    targetModule: 'workspace',
  },
  {
    id: 'fix-errors',
    label: 'Fix Compilation Errors',
    description: 'Diagnose real build logs and generate targeted source patches.',
    icon: 'fix',
    available: true,
    action: 'navigate',
    targetModule: 'repair',
    requiresProject: true,
  },
  {
    id: 'build-apk',
    label: 'Build APK',
    description: 'Configure Gradle settings, export project ZIP, or trigger GitHub Actions APK.',
    icon: 'build',
    available: true,
    action: 'navigate',
    targetModule: 'build',
    requiresProject: true,
  },
  {
    id: 'analyze-logs',
    label: 'Analyze Build Logs',
    description: 'Parse Gradle, Kotlin, Java, AAPT, or server logs into structured errors.',
    icon: 'terminal',
    available: true,
    action: 'chat-prompt',
    chatMode: 'debugging',
    promptPlaceholder: 'Paste your real Gradle/Kotlin/Java build log here…',
  },
  {
    id: 'github-explorer',
    label: 'GitHub Repository Explorer',
    description: 'Inspect GitHub permissions, branches, and remote source files.',
    icon: 'github',
    available: true,
    action: 'github-panel',
  },
  {
    id: 'file-reader',
    label: 'File Reader',
    description: 'Open any project or local file inside the Universal File Viewer.',
    icon: 'read',
    available: true,
    action: 'open-file',
  },
  {
    id: 'file-editor',
    label: 'File Editor',
    description: 'Edit Kotlin, Java, XML, Gradle, JSON, or Markdown in the Universal Editor.',
    icon: 'code',
    available: true,
    action: 'navigate',
    targetModule: 'code',
    requiresProject: true,
  },
  {
    id: 'image-understanding',
    label: 'Image Understanding',
    description: 'Attach a UI screenshot for real backend vision inspection (/api/ai/inspect-screenshot).',
    icon: 'image',
    available: true,
    availabilityNote: 'Requires reachable backend with GEMINI_API_KEY; temp files auto-delete after session.',
    action: 'attach-image',
    chatMode: 'debugging',
  },
  {
    id: 'document-analysis',
    label: 'Document Analysis',
    description: 'Read and analyze local text, Markdown, JSON, XML, and code documents.',
    icon: 'file',
    available: true,
    availabilityNote: 'Text/code/Markdown/JSON/XML only (binary PDF/DOCX parsing not installed).',
    action: 'attach-doc',
    chatMode: 'analysis',
  },
  {
    id: 'project-analysis',
    label: 'Project Analysis',
    description: 'Run deterministic audit of files, quality gates, security, and architecture.',
    icon: 'search',
    available: true,
    action: 'run-analysis',
    requiresProject: true,
  },
  {
    id: 'ui-designer',
    label: 'UI Designer',
    description: 'Visually edit Android screens, Material components, and XML layouts.',
    icon: 'designer',
    available: true,
    action: 'navigate',
    targetModule: 'designer',
    requiresProject: true,
  },
  {
    id: 'code-generator',
    label: 'Code Generator',
    description: 'Generate targeted Kotlin, Java, Python, TypeScript, or SQL code snippets.',
    icon: 'aiSpark',
    available: true,
    action: 'chat-prompt',
    chatMode: 'coding',
    promptPlaceholder: 'Describe the class, function, or screen code to generate…',
  },
  {
    id: 'dependency-analyzer',
    label: 'Dependency Analyzer',
    description: 'Inspect plugin dependencies, licenses, and Gradle library rationale.',
    icon: 'layers',
    available: true,
    action: 'navigate',
    targetModule: 'security',
    requiresProject: true,
  },
  {
    id: 'manifest-analyzer',
    label: 'Android Manifest Analyzer',
    description: 'Audit requested permissions, exported flags, and manifest safety.',
    icon: 'security',
    available: true,
    action: 'navigate',
    targetModule: 'security',
    requiresProject: true,
  },
  {
    id: 'apk-diagnostics',
    label: 'APK Diagnostics',
    description: 'Inspect build config, toolchain checks, and offline readiness status.',
    icon: 'tools',
    available: true,
    action: 'navigate',
    targetModule: 'tools',
    requiresProject: true,
  },
];
