import { registerPlugin } from '@capacitor/core';
import { isNativeApk } from './aiClient';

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
  | 'IMPLEMENTED (UNTESTED ON PHONE)'
  | 'PLATFORM LIMITATION'
  | 'OPTIONAL FALLBACK'
  | 'TESTED ON DEVICE';

export interface PhoneCapabilityItem {
  id: string;
  capability: string;
  status: PhoneCapabilityStatus;
  detail: string;
}

interface MobileBuilderNative {
  getDeviceCapabilities(): Promise<Omit<MobileDeviceCapabilities, 'source'>>;
  pickSafFolder(): Promise<{ uri: string }>;
  installApk(params: { apkPath?: string; contentUri?: string }): Promise<{ launched: boolean; uri: string }>;
  openTermux(): Promise<{ launched: boolean }>;
}

const MobileBuilder = registerPlugin<MobileBuilderNative>('MobileBuilder');

/**
 * Honest hardware recommendation for on-device local AI inference.
 * Never assumes a phone has desktop RAM or GPU memory.
 */
export function estimateLocalAiTier(totalRamMb: number): LocalAiTierInfo {
  if (!totalRamMb || totalRamMb < 4096) {
    return {
      tier: 'rule-only',
      label: 'Offline Rule Engine + Online AI',
      recommendedModel: 'Built-in deterministic blueprint engine (0 MB RAM overhead)',
      note: 'Phones under ~4 GB RAM cannot safely run local LLMs alongside Android UI or Gradle builds.',
    };
  }
  if (totalRamMb < 6144) {
    return {
      tier: 'tiny-0.5b',
      label: 'Tiny Quantized LLM (Q4)',
      recommendedModel: 'qwen2.5-coder:0.5b / tinyllama Q4 (Termux llama.cpp)',
      note: 'Fits tightly in 4–6 GB RAM. Close background apps before compiling APKs.',
    };
  }
  if (totalRamMb < 9216) {
    return {
      tier: 'compact-1.5b',
      label: 'Compact Coding LLM (Q4)',
      recommendedModel: 'qwen2.5-coder:1.5b Q4_K_M (Termux llama.cpp / Ollama)',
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
      // Fall through cleanly if running inside an older APK built before MobileBuilderPlugin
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
    return { ok: false, error: 'Launch Termux directly from your phone home screen (browser cannot start native apps).' };
  }
  try {
    await MobileBuilder.openTermux();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Termux not installed.' };
  }
}

/**
 * Honest Phone-First Capability Matrix.
 * Rule: Never label a capability READY until it has passed mobile runtime testing on a physical phone.
 */
export function getPhoneFirstCapabilityMatrix(caps: MobileDeviceCapabilities | null): PhoneCapabilityItem[] {
  const isNative = caps?.source === 'native-android';
  return [
    {
      id: 'offline-codegen',
      capability: 'On-Phone Kotlin/XML/Room/MP3/Video/PDF/Game Codegen',
      status: 'IMPLEMENTED (UNTESTED ON PHONE)',
      detail: 'Runs locally with zero internet and zero PC. Verify project ZIP export on your phone.',
    },
    {
      id: 'saf-sdcard',
      capability: 'Phone Internal Storage & SD Card (Android SAF)',
      status: isNative ? 'IMPLEMENTED (UNTESTED ON PHONE)' : 'PLATFORM LIMITATION',
      detail: isNative
        ? 'MobileBuilderPlugin uses ACTION_OPEN_DOCUMENT_TREE with persistable permissions.'
        : 'Web browser sandbox cannot grant persistent Android SD card folder trees; install the APK to use SAF.',
    },
    {
      id: 'on-device-compile',
      capability: 'Offline APK Compilation on Phone (Termux ARM64 JDK 17 + Gradle + aapt2)',
      status: 'IMPLEMENTED (UNTESTED ON PHONE)',
      detail:
        'PC is NOT required. Use mobile-builder/setup-termux.sh to run OpenJDK 17, Gradle, ARM64 aapt2 & on-device agent on 127.0.0.1:4141.',
    },
    {
      id: 'webview-direct-jdk',
      capability: 'Compiling APKs directly inside WebView JS without Termux',
      status: 'PLATFORM LIMITATION',
      detail:
        'Android OS security (W^X / SELinux) blocks executing JDK, aapt2, and Gradle binaries inside a plain WebView sandbox.',
    },
    {
      id: 'apk-install',
      capability: 'On-Phone APK Installation (Native Package Installer)',
      status: isNative ? 'IMPLEMENTED (UNTESTED ON PHONE)' : 'PLATFORM LIMITATION',
      detail: isNative
        ? 'Uses FileProvider + REQUEST_INSTALL_PACKAGES intent with user permission prompt.'
        : 'Requires the installed Android APK (browsers download APKs instead of launching Package Installer).',
    },
    {
      id: 'wireless-adb',
      capability: 'PC-Free Device Testing (Android 11+ Wireless Debugging ADB / ApplicationExitInfo)',
      status: 'IMPLEMENTED (UNTESTED ON PHONE)',
      detail:
        'Use mobile-builder/wireless-adb-helper.sh to self-pair on 127.0.0.1 without a computer, plus native ApplicationExitInfo crash checks.',
    },
    {
      id: 'local-llm',
      capability: 'On-Phone Local AI (Termux llama.cpp / Ollama + Auto Hybrid Fallback)',
      status: 'IMPLEMENTED (UNTESTED ON PHONE)',
      detail:
        'Connects to loopback 127.0.0.1 AI servers when phone RAM allows, with automatic fallback to Offline Rule Engine or Online Pro.',
    },
    {
      id: 'cloud-fallback',
      capability: 'Optional Remote Cloud Build (GitHub Actions — Zero PC Needed)',
      status: 'OPTIONAL FALLBACK',
      detail:
        'Recommended on low-RAM phones or before Termux SDK packages finish downloading. Not mandatory if Termux toolchain is installed.',
    },
  ];
}
