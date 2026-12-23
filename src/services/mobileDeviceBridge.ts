import { registerPlugin } from '@capacitor/core';
import { GeneratedFile } from '../types/factory';
import { isNativeApk } from './aiClient';

export type NativeComponentSlot = 'sdk' | 'compilers' | 'jdk' | 'signer' | 'gradle-cache' | 'aapt2';
export type ToolchainArtifactId = 'ecj' | 'kotlinc' | 'd8' | 'apksig';

export interface ToolchainCatalogItem {
  id: ToolchainArtifactId;
  slot: NativeComponentSlot;
  fileName: string;
  label: string;
  sourceHost: string;
}

export interface BuildProgressEvent {
  stage: string;
  percent: number;
  message: string;
}

export interface OnDeviceBuildOutcome {
  success: boolean;
  verified: boolean;
  stage: string;
  apkPath: string;
  sizeBytes: number;
  sha256: string;
  packageName: string;
  versionName: string;
  error?: string;
}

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
  downloadToolchainComponent(params: { artifactId: ToolchainArtifactId }): Promise<{
    ok: boolean;
    artifactId: ToolchainArtifactId;
    filePath: string;
    sizeBytes: number;
    sha256: string;
    error?: string;
  }>;
  resolveMavenDependency(params: { coordinate: string }): Promise<{
    ok: boolean;
    coordinate: string;
    filePath: string;
    sizeBytes: number;
    sha256: string;
  }>;
  compileApkOnDevice(params: { slug: string; minify?: boolean }): Promise<OnDeviceBuildOutcome>;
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
  pickSafFolder(): Promise<{ uri: string; persisted?: boolean; name?: string }>;
  pickSafDocuments(params: { mimeType?: string; multiple?: boolean }): Promise<{
    ok: boolean;
    documents: Array<{ uri: string; name: string; sizeBytes: number; persisted: boolean }>;
  }>;
  createSafDocument(params: { suggestedName: string; mimeType?: string }): Promise<{
    ok: boolean;
    uri: string;
    name: string;
    sizeBytes: number;
    persisted: boolean;
  }>;
  getPersistedSafFolders(): Promise<{
    ok: boolean;
    folders: Array<{
      uri: string;
      name: string;
      canRead: boolean;
      canWrite: boolean;
      accessible: boolean;
      persistedTime: number;
    }>;
  }>;
  releaseSafFolder(params: { treeUri: string }): Promise<{ ok: boolean }>;
  checkSafAvailability(params: { treeUri: string }): Promise<{
    ok: boolean;
    accessible: boolean;
    canWrite: boolean;
    name: string;
  }>;
  listWorkspaceFiles(params: { treeUri: string }): Promise<{
    ok: boolean;
    files: Array<{ path: string; size: number; largeFile?: boolean }>;
  }>;
  readWorkspaceFile(params: {
    treeUri: string;
    relativePath: string;
    maxBytes?: number;
  }): Promise<{
    ok: boolean;
    path: string;
    content: string;
    sizeBytes?: number;
    readBytes?: number;
    truncated?: boolean;
    hasBom?: boolean;
    eol?: 'LF' | 'CRLF';
  }>;
  writeWorkspaceFile(params: {
    treeUri: string;
    relativePath: string;
    content: string;
    hasBom?: boolean;
  }): Promise<{ ok: boolean; path: string; writtenBytes?: number; verified?: boolean }>;
  readSafFileChunk(params: {
    uri?: string;
    treeUri?: string;
    relativePath?: string;
    offset: number;
    length?: number;
  }): Promise<{
    ok: boolean;
    offset: number;
    bytesRead: number;
    fileSize: number;
    eof: boolean;
    base64: string;
  }>;
  writeSafFileChunk(params: {
    uri?: string;
    treeUri?: string;
    relativePath?: string;
    base64: string;
    append?: boolean;
  }): Promise<{ ok: boolean; bytesWritten: number }>;
  readSafDocumentUri(params: {
    uri: string;
    maxBytes?: number;
  }): Promise<{
    ok: boolean;
    uri: string;
    name: string;
    content: string;
    sizeBytes?: number;
    readBytes?: number;
    truncated?: boolean;
    hasBom?: boolean;
    eol?: 'LF' | 'CRLF';
  }>;
  writeSafDocumentUri(params: {
    uri: string;
    content: string;
    hasBom?: boolean;
  }): Promise<{
    ok: boolean;
    uri: string;
    writtenBytes?: number;
    sha256?: string;
    verified?: boolean;
  }>;
  createSafEntry(params: {
    treeUri: string;
    relativePath: string;
    isDirectory?: boolean;
  }): Promise<{ ok: boolean; path: string; uri: string }>;
  renameSafEntry(params: {
    treeUri: string;
    relativePath: string;
    newName: string;
  }): Promise<{ ok: boolean; uri: string; name: string }>;
  deleteSafEntry(params: {
    treeUri: string;
    relativePath: string;
  }): Promise<{ ok: boolean; deleted: boolean }>;
  copySafEntry(params: {
    sourceUri?: string;
    destTreeUri: string;
    sourceRelativePath?: string;
    destRelativePath: string;
  }): Promise<{ ok: boolean; bytesCopied: number; destPath: string }>;
  getLocalAiStatus(): Promise<{
    nativeRuntimePresent: boolean;
    runtimeDetail: string;
    totalRamMb: number;
    availableRamMb: number;
    freeStorageMb: number;
    modelsDir: string;
    models: Array<{
      id: 'qwen2.5-coder-0.5b' | 'qwen2.5-coder-1.5b' | 'qwen2.5-coder-3b';
      displayName: string;
      fileName: string;
      approxMb: number;
      minRamMb: number;
      specialization: string;
      installed: boolean;
      sizeBytes: number;
    }>;
  }>;
  downloadLocalModel(params: { modelId: string }): Promise<{
    ok: boolean;
    modelId: string;
    filePath: string;
    sizeBytes: number;
    sha256: string;
  }>;
  deleteLocalModel(params: { modelId: string }): Promise<{ ok: boolean }>;
  inferLocalModel(params: { modelId: string; prompt: string }): Promise<{ ok: boolean; output: string }>;
  installApk(params: { apkPath?: string; contentUri?: string }): Promise<{ launched: boolean; uri: string }>;
  createTempSession(params: { sessionId: string; ttlMs?: number }): Promise<{
    ok: boolean;
    sessionId: string;
    ttlMs: number;
  }>;
  saveTempAttachment(params: {
    sessionId: string;
    fileName: string;
    mimeType?: string;
    base64: string;
    isThumbnail?: boolean;
  }): Promise<{ ok: boolean; fileName: string; sizeBytes: number }>;
  listTempAttachments(params: { sessionId: string }): Promise<{
    ok: boolean;
    exists: boolean;
    fileCount: number;
  }>;
  markTempSessionForCleanup(params: { sessionId: string }): Promise<{ ok: boolean }>;
  clearTempSession(params: { sessionId: string }): Promise<{
    cleared: boolean;
    verified: boolean;
    remainingCount: number;
    attempts: number;
    message: string;
    error?: string;
  }>;
  sweepExpiredTempSessions(params: { defaultTtlMs?: number }): Promise<{
    ok: boolean;
    removedSessions: number;
    skippedActive: number;
    failedSessions: number;
  }>;
  openTermux(): Promise<{ launched: boolean }>;
  addListener(
    eventName: 'buildProgress',
    listenerFunc: (event: BuildProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'localModelProgress',
    listenerFunc: (event: { modelId: string; percent: number; message: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const MobileBuilder = registerPlugin<MobileBuilderNative>('MobileBuilder');

const SAFE_MAVEN_COORD = /^[A-Za-z0-9._-]+:[A-Za-z0-9._-]+:[A-Za-z0-9._+-]+$/;

export const TOOLCHAIN_DOWNLOAD_CATALOG: ToolchainCatalogItem[] = [
  {
    id: 'ecj',
    slot: 'compilers',
    fileName: 'ecj-3.38.0.jar',
    label: 'ECJ Java Compiler (3.38.0)',
    sourceHost: 'repo.maven.apache.org',
  },
  {
    id: 'kotlinc',
    slot: 'compilers',
    fileName: 'kotlin-compiler-embeddable-2.0.21.jar',
    label: 'Kotlin Compiler (2.0.21)',
    sourceHost: 'repo.maven.apache.org',
  },
  {
    id: 'd8',
    slot: 'jdk',
    fileName: 'r8-8.7.18.jar',
    label: 'D8 / R8 DEX Compiler (8.7.18)',
    sourceHost: 'dl.google.com',
  },
  {
    id: 'apksig',
    slot: 'signer',
    fileName: 'apksig-8.7.3.jar',
    label: 'APK Signer apksig (8.7.3)',
    sourceHost: 'dl.google.com',
  },
];

/**
 * Default catalog shown honestly in the In-App Setup Wizard when inspecting from a web browser
 * or before the in-app engine workspace has been initialized on Android.
 */
export const DEFAULT_NATIVE_COMPONENTS: NativeEngineComponent[] = [
  { id: 'sdk', name: 'Android SDK Platform (android.jar)', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/sdk' },
  { id: 'compilers', name: 'Kotlin / Java Compiler (ECJ / kotlinc JAR)', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/compilers' },
  { id: 'jdk', name: 'JDK Runtime / D8-R8 DEX Compiler', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/jdk' },
  { id: 'signer', name: 'APK Signer (apksig / debug.p12 keystore)', installed: false, fileCount: 0, sizeBytes: 0, path: 'filesDir/build-engine/signer' },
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

export async function downloadToolchainJar(artifactId: ToolchainArtifactId): Promise<
  | { ok: true; artifactId: ToolchainArtifactId; filePath: string; sizeBytes: number; sha256: string }
  | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'Automatic HTTPS toolchain download runs inside the installed Nice App Factory Android APK (no Termux or PC needed).',
    };
  }
  try {
    const res = await MobileBuilder.downloadToolchainComponent({ artifactId });
    if (!res.ok) return { ok: false, error: res.error || `Failed downloading ${artifactId}.` };
    return {
      ok: true,
      artifactId: res.artifactId,
      filePath: res.filePath,
      sizeBytes: res.sizeBytes,
      sha256: res.sha256,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : `Failed downloading ${artifactId}.` };
  }
}

export async function resolveMavenDep(coordinate: string): Promise<
  | { ok: true; coordinate: string; filePath: string; sizeBytes: number; sha256: string }
  | { ok: false; error: string }
> {
  const cleaned = coordinate.trim();
  if (!SAFE_MAVEN_COORD.test(cleaned)) {
    return { ok: false, error: 'Enter a valid Maven coordinate (group:artifact:version).' };
  }
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'Maven dependency caching runs inside the installed Nice App Factory Android APK.',
    };
  }
  try {
    const res = await MobileBuilder.resolveMavenDependency({ coordinate: cleaned });
    return {
      ok: true,
      coordinate: res.coordinate,
      filePath: res.filePath,
      sizeBytes: res.sizeBytes,
      sha256: res.sha256,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Maven dependency resolution failed.' };
  }
}

export async function runOnDeviceApkBuild(
  slug: string,
  minify = false
): Promise<OnDeviceBuildOutcome> {
  if (!isNativeApk()) {
    return {
      success: false,
      verified: false,
      stage: 'environment',
      apkPath: '',
      sizeBytes: 0,
      sha256: '',
      packageName: '',
      versionName: '',
      error:
        '7-stage on-device APK compilation runs inside the installed Nice App Factory Android APK. Use GitHub Actions Cloud Build from the browser.',
    };
  }
  try {
    const res = await MobileBuilder.compileApkOnDevice({ slug, minify });
    // Strict honesty gate: never report success unless verified APK exists with valid metadata.
    const strictlyVerified =
      res.success === true && res.verified === true && res.sizeBytes > 0 && Boolean(res.packageName);
    return {
      ...res,
      success: strictlyVerified,
      verified: strictlyVerified,
      error: strictlyVerified
        ? undefined
        : res.error || `Build stopped at stage '${res.stage}' without a verified APK.`,
    };
  } catch (err) {
    return {
      success: false,
      verified: false,
      stage: 'bridge',
      apkPath: '',
      sizeBytes: 0,
      sha256: '',
      packageName: '',
      versionName: '',
      error: err instanceof Error ? err.message : 'Native compiler invocation failed.',
    };
  }
}

export async function subscribeBuildProgress(
  listener: (event: BuildProgressEvent) => void
): Promise<() => Promise<void>> {
  if (!isNativeApk()) {
    return async () => {};
  }
  try {
    const handle = await MobileBuilder.addListener('buildProgress', listener);
    return async () => {
      await handle.remove();
    };
  } catch {
    return async () => {};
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

export interface PersistedSafFolder {
  uri: string;
  name: string;
  canRead: boolean;
  canWrite: boolean;
  accessible: boolean;
  persistedTime: number;
}

export interface SafFileReadResult {
  content: string;
  sizeBytes: number;
  readBytes: number;
  truncated: boolean;
  hasBom: boolean;
  eol: 'LF' | 'CRLF';
}

export async function pickPhoneSafFolder(): Promise<
  { ok: true; uri: string; persisted: boolean; name: string } | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'Native SAF folder picker (Internal + SD card) runs inside the installed Nice App Factory Android APK.',
    };
  }
  try {
    const res = await MobileBuilder.pickSafFolder();
    return { ok: true, uri: res.uri, persisted: Boolean(res.persisted), name: res.name || 'Android SAF Folder' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'SAF folder picker unavailable in this APK build.' };
  }
}

export async function getPersistedPhoneSafFolders(): Promise<
  { ok: true; folders: PersistedSafFolder[] } | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Persisted SAF folder grants are available only inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.getPersistedSafFolders();
    return { ok: true, folders: res.folders || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not inspect persisted SAF grants.' };
  }
}

export async function releasePhoneSafFolder(treeUri: string): Promise<boolean> {
  if (!isNativeApk()) return false;
  try {
    const res = await MobileBuilder.releaseSafFolder({ treeUri });
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export async function checkPhoneSafAvailability(treeUri: string): Promise<
  { ok: true; accessible: boolean; canWrite: boolean; name: string } | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF availability checks run inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.checkSafAvailability({ treeUri });
    return { ok: true, accessible: res.accessible, canWrite: res.canWrite, name: res.name || '' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Storage check failed.' };
  }
}

export async function pickPhoneSafDocuments(params: {
  mimeType?: string;
  multiple?: boolean;
}): Promise<
  | { ok: true; documents: Array<{ uri: string; name: string; sizeBytes: number; persisted: boolean }> }
  | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Native ACTION_OPEN_DOCUMENT picker runs inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.pickSafDocuments(params);
    return { ok: true, documents: res.documents || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Document picker failed.' };
  }
}

export async function createPhoneSafDocument(params: {
  suggestedName: string;
  mimeType?: string;
}): Promise<{ ok: true; uri: string; name: string } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Native ACTION_CREATE_DOCUMENT runs inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.createSafDocument(params);
    return { ok: true, uri: res.uri, name: res.name };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Create document failed.' };
  }
}

export async function readSafDocumentUri(
  uri: string,
  maxBytes = 8 * 1024 * 1024
): Promise<{ ok: true; data: SafFileReadResult & { name: string } } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF content:// document reading runs inside the installed Android APK.' };
  }
  try {
    const res = await MobileBuilder.readSafDocumentUri({ uri, maxBytes });
    return {
      ok: true,
      data: {
        name: res.name || 'document.txt',
        content: res.content,
        sizeBytes: res.sizeBytes ?? res.content.length,
        readBytes: res.readBytes ?? res.content.length,
        truncated: Boolean(res.truncated),
        hasBom: Boolean(res.hasBom),
        eol: res.eol === 'CRLF' ? 'CRLF' : 'LF',
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not read selected document.' };
  }
}

export async function writeSafDocumentUri(
  uri: string,
  content: string,
  hasBom = false
): Promise<{ ok: true; writtenBytes: number; verified: boolean; sha256?: string } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF content:// document saving runs inside the installed Android APK.' };
  }
  try {
    const res = await MobileBuilder.writeSafDocumentUri({ uri, content, hasBom });
    return {
      ok: true,
      writtenBytes: res.writtenBytes ?? content.length,
      verified: Boolean(res.verified),
      sha256: res.sha256,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not write to selected document.' };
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

export async function listSafWorkspaceFiles(treeUri: string): Promise<
  { ok: true; files: Array<{ path: string; size: number; largeFile?: boolean }> } | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF folder listing runs inside the installed Nice App Factory Android APK.' };
  }
  try {
    const res = await MobileBuilder.listWorkspaceFiles({ treeUri });
    return { ok: true, files: res.files || [] };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not list SAF folder.' };
  }
}

export async function readSafWorkspaceFile(
  treeUri: string,
  relativePath: string,
  maxBytes = 8 * 1024 * 1024
): Promise<{ ok: true; data: SafFileReadResult } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF file reading runs inside the installed Nice App Factory Android APK.' };
  }
  try {
    const res = await MobileBuilder.readWorkspaceFile({ treeUri, relativePath, maxBytes });
    return {
      ok: true,
      data: {
        content: res.content,
        sizeBytes: res.sizeBytes ?? res.content.length,
        readBytes: res.readBytes ?? res.content.length,
        truncated: Boolean(res.truncated),
        hasBom: Boolean(res.hasBom),
        eol: res.eol === 'CRLF' ? 'CRLF' : 'LF',
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not read SAF file.' };
  }
}

export async function writeSafWorkspaceFile(
  treeUri: string,
  relativePath: string,
  content: string,
  hasBom = false
): Promise<{ ok: true; writtenBytes: number; verified: boolean } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF file saving runs inside the installed Nice App Factory Android APK.' };
  }
  try {
    const res = await MobileBuilder.writeWorkspaceFile({ treeUri, relativePath, content, hasBom });
    return {
      ok: true,
      writtenBytes: res.writtenBytes ?? content.length,
      verified: Boolean(res.verified),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not write SAF file.' };
  }
}

export async function createSafWorkspaceEntry(
  treeUri: string,
  relativePath: string,
  isDirectory = false
): Promise<{ ok: true; uri: string } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF file/folder creation runs inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.createSafEntry({ treeUri, relativePath, isDirectory });
    return { ok: true, uri: res.uri };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed creating SAF entry.' };
  }
}

export async function renameSafWorkspaceEntry(
  treeUri: string,
  relativePath: string,
  newName: string
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF rename runs inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.renameSafEntry({ treeUri, relativePath, newName });
    return { ok: true, name: res.name };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed renaming SAF entry.' };
  }
}

export async function deleteSafWorkspaceEntry(
  treeUri: string,
  relativePath: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'SAF delete runs inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.deleteSafEntry({ treeUri, relativePath });
    if (!res.deleted) return { ok: false, error: 'Storage provider did not delete the entry.' };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed deleting SAF entry.' };
  }
}

export async function copySafWorkspaceEntry(params: {
  sourceUri?: string;
  destTreeUri: string;
  sourceRelativePath?: string;
  destRelativePath: string;
}): Promise<{ ok: true; bytesCopied: number } | { ok: false; error: string }> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Buffered SAF copy runs inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.copySafEntry(params);
    return { ok: true, bytesCopied: res.bytesCopied };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Buffered SAF copy failed.' };
  }
}

export async function fetchLocalAiStatus(): Promise<
  | {
      ok: true;
      data: {
        nativeRuntimePresent: boolean;
        runtimeDetail: string;
        totalRamMb: number;
        availableRamMb: number;
        freeStorageMb: number;
        modelsDir: string;
        models: Array<{
          id: 'qwen2.5-coder-0.5b' | 'qwen2.5-coder-1.5b' | 'qwen2.5-coder-3b';
          displayName: string;
          fileName: string;
          approxMb: number;
          minRamMb: number;
          specialization: string;
          installed: boolean;
          sizeBytes: number;
        }>;
      };
    }
  | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return {
      ok: false,
      error: 'Direct on-device GGUF storage requires the installed Nice App Factory Android APK.',
    };
  }
  try {
    const data = await MobileBuilder.getLocalAiStatus();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Local AI status unavailable.' };
  }
}

export async function downloadLocalGgufModel(modelId: string): Promise<
  | { ok: true; filePath: string; sizeBytes: number; sha256: string }
  | { ok: false; error: string }
> {
  if (!isNativeApk()) {
    return { ok: false, error: 'Downloading GGUF models to device storage runs inside the Android APK.' };
  }
  try {
    const res = await MobileBuilder.downloadLocalModel({ modelId });
    return { ok: true, filePath: res.filePath, sizeBytes: res.sizeBytes, sha256: res.sha256 };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Model download failed.' };
  }
}

export async function deleteLocalGgufModel(modelId: string): Promise<boolean> {
  if (!isNativeApk()) return false;
  try {
    const res = await MobileBuilder.deleteLocalModel({ modelId });
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export async function subscribeLocalModelProgress(
  listener: (event: { modelId: string; percent: number; message: string }) => void
): Promise<() => Promise<void>> {
  if (!isNativeApk()) return async () => {};
  try {
    const handle = await MobileBuilder.addListener('localModelProgress', listener);
    return async () => {
      await handle.remove();
    };
  } catch {
    return async () => {};
  }
}

export async function createNativeTempSession(sessionId: string, ttlMs?: number) {
  if (!isNativeApk()) return { ok: false, sessionId, ttlMs: ttlMs || 21600000 };
  return MobileBuilder.createTempSession({ sessionId, ttlMs });
}

export async function saveNativeTempAttachment(params: {
  sessionId: string;
  fileName: string;
  mimeType?: string;
  base64: string;
  isThumbnail?: boolean;
}) {
  if (!isNativeApk()) return { ok: false, fileName: params.fileName, sizeBytes: 0 };
  return MobileBuilder.saveTempAttachment(params);
}

export async function markNativeTempSessionForCleanup(sessionId: string) {
  if (!isNativeApk()) return { ok: false };
  return MobileBuilder.markTempSessionForCleanup({ sessionId });
}

export async function clearNativeTempSession(sessionId: string) {
  if (!isNativeApk()) {
    return {
      cleared: true,
      verified: true,
      remainingCount: 0,
      attempts: 0,
      message: 'Temporary screenshots and attachments have been cleared.',
    };
  }
  return MobileBuilder.clearTempSession({ sessionId });
}

export async function sweepNativeExpiredTempSessions(defaultTtlMs?: number) {
  if (!isNativeApk()) return { ok: true, removedSessions: 0, skippedActive: 0, failedSessions: 0 };
  return MobileBuilder.sweepExpiredTempSessions({ defaultTtlMs });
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
      capability: '7-Stage On-Device APK Compiler (AAPT2, ECJ/kotlinc, D8/R8, apksig, Verify)',
      status: !isNative ? 'SETUP REQUIRED' : allComponentsPresent ? 'IMPLEMENTED (UNTESTED ON PHONE)' : 'SETUP REQUIRED',
      detail: engine?.hasNativeAapt2
        ? 'Native libaapt2.so detected. Compile & verify a real APK on a physical phone before marking tested.'
        : 'Compiler engine implemented without Termux/PC; requires bundled ARM64 libaapt2.so (jniLibs), android.jar, debug.p12 keystore, and physical phone verification.',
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
        ? 'Opens APKs via Android system Share / Files chooser (Play-Protect-safe, without REQUEST_INSTALL_PACKAGES).'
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
