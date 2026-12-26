import { ModuleId } from '../types/factory';
import { ActionIconName } from '../ui/iconRegistry';
import { ChatAiMode } from '../services/chatStore';

export type FactoryToolId =
  | 'create-app'
  | 'modify-app'
  | 'fix-errors'
  | 'build-apk'
  | 'analyze-logs'
  | 'github-explorer'
  | 'image-understanding';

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
 * Focused APK Create, APK Update, and Screenshot Fix capabilities.
 */
export const FACTORY_TOOLS: FactoryToolDefinition[] = [
  {
    id: 'create-app',
    label: 'Create Android APK',
    description: 'Generate a full native Kotlin or Java Android APK project from a prompt.',
    icon: 'android',
    available: true,
    action: 'chat-prompt',
    chatMode: 'apk-create',
    promptPlaceholder: 'Describe the Android APK you want to create…',
  },
  {
    id: 'modify-app',
    label: 'Update Existing APK',
    description: 'Update screens, features, tools, GUI layout, or logic in the active APK.',
    icon: 'edit',
    available: true,
    action: 'chat-prompt',
    chatMode: 'apk-update',
    requiresProject: true,
    promptPlaceholder: 'Describe the updates to apply to the active APK…',
  },
  {
    id: 'image-understanding',
    label: 'Fix from Screenshot',
    description: 'Attach an APK error, GUI, tool, or logic screenshot for Gemini Vision diagnosis and patching.',
    icon: 'image',
    available: true,
    availabilityNote: 'Requires reachable backend with GEMINI_API_KEY; temp screenshots auto-delete.',
    action: 'attach-image',
    chatMode: 'apk-fix',
  },
  {
    id: 'analyze-logs',
    label: 'Fix Build Logs',
    description: 'Paste Gradle, Kotlin, Java, ViewBinding, or AAPT logs to diagnose and patch errors.',
    icon: 'terminal',
    available: true,
    action: 'chat-prompt',
    chatMode: 'apk-fix',
    promptPlaceholder: 'Paste your Gradle/Kotlin/Java build log here…',
  },
  {
    id: 'fix-errors',
    label: 'Log & Patch Repair',
    description: 'Open Build Repair to inspect patches and apply verified file fixes.',
    icon: 'fix',
    available: true,
    action: 'navigate',
    targetModule: 'repair',
    requiresProject: true,
  },
  {
    id: 'build-apk',
    label: 'Build APK',
    description: 'Trigger Play-Protect-safe GitHub Actions cloud APK builds and download artifacts.',
    icon: 'build',
    available: true,
    action: 'github-panel',
  },
  {
    id: 'github-explorer',
    label: 'GitHub & Build Center',
    description: 'Connect GitHub, select repository, inspect build runs, and download APKs.',
    icon: 'github',
    available: true,
    action: 'github-panel',
  },
];
