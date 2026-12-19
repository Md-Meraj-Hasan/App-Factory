import { registerPlugin } from '@capacitor/core';
import { GeneratedFile } from '../types/factory';
import { isNativeApk } from './aiClient';

export type NativeComponentSlot = 'sdk' | 'compilers' | 'jdk' | 'signer' | 'gradle-cache' | 'aapt2';

export interface NativeEngineComponent {
  id: NativeComponentSlot;
  name: string;
  installed: boolean;
  fileCount: number;
  sizeBytes: number;
  path: string;
}

export interface NativeEngineStatus {
  initialized: boolean;
  engineRoot: string;
  hasNativeAapt2: boolean;
  installedCount: number;
  totalCount: number;
  wxPolicyNote: string;
  components: NativeEngineComponent[];
}

export interface MobileExitReason {
  reason: number;
  description: string;
  timestamp: number;
  pssKb: number;
}

export interface MobileDeviceCapabilities {
  source: 'native-android' | 'browser-estimate';
  androidApi?: number;
  androidVersion?: string;
  manufacturer?: string;
  model?: string;
  primaryAbi: string;
  nativeLibDir?: string;
  totalRamMb: number;
  availableRamMb: number;
  freeStorageMb: number;
  lowMemory: boolean;
  termuxInstalled: boolean;
  shizukuInstalled: boolean;
  canRequestPackageInstalls: boolean;
  recentExitReasons: MobileExitReason[];
}

export interface LocalAiTierInfo {
  tier: 'rule-only' | 'tiny-0.5b' | 'compact-1.5b' | 'balanced-3b' | 'pro-7b';
  label: string;
  recommendedModel: string;
  note: string;
}

export type PhoneCapabilityStatus =
  | 'SETUP REQUIRED'
  | 'IMPLEMENTED (UNTESTED ON PHONE)'
  | 'GITHUB CLOUD READY'
  | 'OPTIONAL ADVANCED'
  | 'PLATFORM LIMITATION'
  | 'TESTED ON DEVICE';

export interface PhoneCapabilityItem {
  id: string;
  capability: string;
  status: PhoneCapabilityStatus;
  detail: string;
}

interface MobileBuilderNative {
  getDeviceCapabilities(): Promise<Omit<MobileDeviceCapabilities, 'source'>>;
  prepareEngineDirectories(): Promise<{ ok: boolean; engineRoot: string; directories: string[] }>;
  getNativeEngineStatus(): Promise<NativeEngineStatus>;
  importEngineComponentFromSaf(params: { slot: NativeComponentSlot }): Promise<{
    ok: boolean;
    slot: NativeComponentSlot;
    fileName: string;
    sizeBytes: number;
    sha256: string;
  }>;
  saveProjectFilesToDevice(params: {
    slug: string;
    files: Array<{ path: string; content: string }>;
  }): Promise<{ ok: boolean; projectDir: string; written: number }>;
  runLocalBuildCheck(params: { slug: string }): Promise<{
    ok: boolean;
    status: string;
    summary: string;
    logPath: string;
  }>;
  getBuildLogs(): Promise<{ ok: boolean; logs: string }>;
  pickSafFolder(): Promise<{ uri: string }>;
  installApk(params: { apkPath?: string; contentUri?: string }): Promise<{ launched: boolean; uri: string }>;
  openTermux(): Promise<{ launched: boolean }>;
}

const MobileBuilder = registerPlugin<MobileBuilderNative>('MobileBuilder');

/**
 * Default catalog shown honestly in the In-App Setup Wizard when inspecting from a web browser
 * or before the in-app engine workspace has been initialized on Android.
 */
export const DEFAULT_NATIVE_COMPONENTS: NativeEngineComponent[] = [
  { id: 'sdk', name: 'Android SDK Platform (android.jar)', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/sdk' },
  { id: 'compilers', name: 'Kotlin / Java Compiler (ECJ / kotlinc JAR)', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/compilers' },
  { id: 'jdk', name: 'JDK Runtime / D8-R8 DEX Compiler', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/jdk' },
  { id: 'signer', name: 'APK Signer (apksig / debug keystore)', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/signer' },
  { id: 'gradle-cache', name: 'Offline Maven / Gradle Dependency Cache', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/gradle-cache' },
  { id: 'aapt2', name: 'Bundled Native AAPT2 (nativeLibraryDir)', installed: false, fileCount: 0, sizeBytes: 0, path: 'nativeLibraryDir/libaapt2.so' },
];

export function estimateLocalAiTier(totalRamMb: number): LocalAiTierInfo {
  if (!totalRamMb || totalRamMb < 4096) {
    return {
      tier: 'rule-only',
      label: 'Offline Rule Engine + Online AI',
      recommendedModel: 'Built-in deterministic blueprint engine (0 MB RAM overhead)',
      note: 'Phones under ~4 GB RAM cannot safely run local LLMs alongside Android UI or compilation.',
    };
  }
  if (totalRamMb < 6144) {
    return {
      tier: 'tiny-0.5b',
      label: 'Tiny Quantized LLM (Q4)',
      recommendedModel: 'qwen2.5-coder:0.5b Q4 (when phone local runtime is configured)',
      note: 'Fits tightly in 4–6 GB RAM. Close background apps before compiling APKs.',
    };
  }
  if (totalRamMb < 9216) {
    return {
      tier: 'compact-1.5b',
      label: 'Compact Coding LLM (Q4)',
      recommendedModel: 'qwen2.5-coder:1.5b Q4_K_M',
      note: 'Balanced offline coding helper for 6–8 GB RAM phones.',
    };
  }
  if (totalRamMb < 12288) {
    return {
      tier: 'balanced-3b',
      label: 'Balanced Coding LLM (Q4)',
      recommendedModel: 'qwen2.5-coder:3b Q4_K_M',
      note: 'Good offline Android Kotlin reasoning on 8–11 GB RAM phones.',
    };
  }
  return {
    tier: 'pro-7b',
    label: 'Pro Local LLM (Q4)',
    recommendedModel: 'qwen2.5-coder:7b Q4_K_M',
    note: 'Suitable for 12 GB+ flagship phones; monitor battery and thermal throttling.',
  };
}

export async function probeMobileDevice(): Promise<MobileDeviceCapabilities> {
  if (isNativeApk()) {
    try {
      const native = await MobileBuilder.getDeviceCapabilities();
      return { source: 'native-android', ...native };
    } catch {
      // Older APK build without MobileBuilderPlugin
    }
  }

  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const approxRamMb = nav?.deviceMemory ? Math.round(nav.deviceMemory * 1024) : 0;
  let freeStorageMb = 0;
  try {
    if (nav?.storage?.estimate) {
      const est = await nav.storage.estimate();
      if (est.quota && est.usage !== undefined) {
        freeStorageMb = Math.max(0, Math.round((est.quota - est.usage) / (1024 * 1024)));
      }
    }
  } catch {
    freeStorageMb = 0;
  }

  return {
    source: 'browser-estimate',
    primaryAbi: 'web-sandbox',
    totalRamMb: approxRamMb,
    availableRamMb: 0,
    freeStorageMb,
    lowMemory: approxRamMb > 0 && approxRamMb < 4096,
    termuxInstalled: false,
    shizukuInstalled: false,
    canRequestPackageInstalls: false,
    recentExitReasons: [],
  };
}

export async function prepareNativeEngine(): Promise<
  { ok: true; engineRoot: string; directories: string[] } | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'In-app build workspace lives inside Android app-private storage (install the Nice App Factory APK to initialize it).',
    };
  }
  try {
    const res = await MobileBuilder.prepareEngineDirectories();
    return { ok: true, engineRoot: res.engineRoot, directories: res.directories };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to initialize engine directories.' };
  }
}

export async function fetchNativeEngineStatus(): Promise<
  { ok: true; status: NativeEngineStatus } | { ok: false; error: string; status: NativeEngineStatus }
> {
  const fallback: NativeEngineStatus = {
    initialized: false,
    engineRoot: 'filesDir/build-engine',
    hasNativeAapt2: false,
    installedCount: 0,
    totalCount: DEFAULT_NATIVE_COMPONENTS.length,
    wxPolicyNote:
      'Android 10+ W^X policy: native binaries (like libaapt2.so) must be bundled in jniLibs (nativeLibraryDir); pure-data JARs load safely from filesDir/build-engine/.',
    components: DEFAULT_NATIVE_COMPONENTS,
  };
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'Browser preview cannot access Android app-private build-engine storage.',
      status: fallback,
    };
  }
  try {
    const status = await MobileBuilder.getNativeEngineStatus();
    return { ok: true, status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Native engine status unavailable in this APK build.',
      status: fallback,
    };
  }
}

export async function importNativeComponent(slot: NativeComponentSlot): Promise<
  | { ok: true; fileName: string; sizeBytes: number; sha256: string }
  | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Component import runs inside the installed Nice App Factory Android APK.' };
  }
  try {
    const res = await MobileBuilder.importEngineComponentFromSaf({ slot });
    return { ok: true, fileName: res.fileName, sizeBytes: res.sizeBytes, sha256: res.sha256 };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Component import failed.' };
  }
}

export async function saveProjectToPhoneStorage(
  slug: string,
  files: GeneratedFile[]
): Promise<{ ok: true; projectDir: string; written: number } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Use Export Project ZIP in browser mode, or install the Android APK to save directly inside phone storage.' };
  }
  try {
    const res = await MobileBuilder.saveProjectFilesToDevice({
      slug,
      files: files.map((f) => ({ path: f.path, content: f.content })),
    });
    return { ok: true, projectDir: res.projectDir, written: res.written };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to save project files on device.' };
  }
}

export async function runNativeBuildPreflight(slug: string): Promise<
  | { ok: true; status: string; summary: string; logPath: string }
  | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'On-device build pre-flight runs inside the installed Android APK. Use GitHub Actions cloud build from the browser.',
    };
  }
  try {
    const res = await MobileBuilder.runLocalBuildCheck({ slug });
    return { ok: true, status: res.status, summary: res.summary, logPath: res.logPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Pre-flight check failed.' };
  }
}

export async function fetchNativeBuildLogs(): Promise<{ ok: true; logs: string } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'In-app build logs are recorded inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.getBuildLogs();
    return { ok: true, logs: res.logs };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to read build logs.' };
  }
}

export async function pickPhoneSafFolder(): Promise<{ ok: true; uri: string } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'Native SAF folder picker (Internal + SD card) runs inside the installed Nice App Factory Android APK.',
    };
  }
  try {
    const res = await MobileBuilder.pickSafFolder();
    return { ok: true, uri: res.uri };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'SAF folder picker unavailable in this APK build.' };
  }
}

export async function installPhoneApk(params: {
  apkPath?: string;
  contentUri?: string;
}): Promise<{ ok: true; uri: string } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'Direct Android APK installation runs inside the installed Nice App Factory Android APK.',
    };
  }
  try {
    const res = await MobileBuilder.installApk(params);
    return { ok: true, uri: res.uri };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'APK installer intent failed.' };
  }
}

export async function openPhoneTermux(): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Optional Termux integration is available only on Android when Termux is installed.' };
  }
  try {
    await MobileBuilder.openTermux();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Optional Termux app is not installed.' };
  }
}

/**
 * Honest Phone-First Capability Matrix (Termux NOT required!).
 * Never claims offline on-device compilation works until physically tested on an Android phone.
 */
export function getPhoneFirstCapabilityMatrix(
  caps: MobileDeviceCapabilities | null,
  engine?: NativeEngineStatus | null
): PhoneCapabilityItem[] {
  const isNative = caps?.source === 'native-android';
  const allComponentsPresent = Boolean(engine && engine.installedCount === engine.totalCount);

  return [
    {
      id: 'github-cloud',
      capability: 'GitHub Repository Sync & Optional GitHub Actions Cloud APK Build',
      status: 'GITHUB CLOUD READY',
      detail: 'No Termux or PC needed. Push code via GitHub API and compile signed/debug APKs & AABs in GitHub Actions.',
    },
    {
      id: 'offline-codegen',
      capability: 'On-Phone Kotlin/XML/Room/MP3/Video/PDF/Game Codegen',
      status: 'IMPLEMENTED (UNTESTED ON PHONE)',
      detail: 'Runs directly inside the app with zero internet, zero Termux, and zero PC.',
    },
    {
      id: 'in-app-engine',
      capability: 'In-App Native Build Engine (filesDir + jniLibs, No Termux)',
      status: !isNative ? 'SETUP REQUIRED' : allComponentsPresent ? 'IMPLEMENTED (UNTESTED ON PHONE)' : 'SETUP REQUIRED',
      detail: engine?.hasNativeAapt2
        ? 'Native AAPT2 detected. Complete component setup and physically verify an APK compile on device.'
        : 'Uses app-private storage for SDK/compiler JARs and requires bundled native libaapt2.so (jniLibs) for Android 10+ W^X compliance.',
    },
    {
      id: 'saf-sdcard',
      capability: 'Phone Internal Storage & SD Card (Android SAF)',
      status: isNative ? 'IMPLEMENTED (UNTESTED ON PHONE)' : 'PLATFORM LIMITATION',
      detail: isNative
        ? 'Uses ACTION_OPEN_DOCUMENT_TREE with persistable permissions for internal folders and SD cards.'
        : 'Browser sandbox cannot grant persistent Android SD card folder trees; install the APK to use SAF.',
    },
    {
      id: 'apk-install',
      capability: 'On-Phone APK Export & Package Installer',
      status: isNative ? 'IMPLEMENTED (UNTESTED ON PHONE)' : 'PLATFORM LIMITATION',
      detail: isNative
        ? 'Launches native Android Package Installer via FileProvider + REQUEST_INSTALL_PACKAGES.'
        : 'Requires the installed Android APK (browsers download APKs instead of invoking Package Installer).',
    },
    {
      id: 'exit-info',
      capability: 'Non-ADB Crash Diagnostics (ApplicationExitInfo)',
      status: isNative ? 'IMPLEMENTED (UNTESTED ON PHONE)' : 'PLATFORM LIMITATION',
      detail: 'Reads Android 11+ historical process exit reasons directly inside the app without ADB or Termux.',
    },
    {
      id: 'optional-termux',
      capability: 'Termux / Wireless Debugging / Desktop Local Agent',
      status: 'OPTIONAL ADVANCED',
      detail: 'Strictly optional for advanced developers. NOT required to create, sync, export, or cloud-build APKs.',
    },
  ];
}
