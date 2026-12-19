#!/usr/bin/env node
/**
 * Nice Local Developer Agent (Windows / macOS / Linux)
 * Zero-dependency companion daemon for Nice App Factory.
 *
 * Security model:
 * - Binds strictly to 127.0.0.1 (never exposed to LAN/WAN).
 * - Requires Bearer token auth on every route except GET /health.
 * - Uses child_process.execFile / spawn with shell: false ONLY (no shell injection).
 * - Confines all project file reads/writes/backups/restores inside WORKSPACE_DIR.
 * - Restricts local AI runtime URLs (Ollama / llama.cpp) to loopback hosts only.
 */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { URL, fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.NICE_AGENT_PORT || 4141);
const HOST = '127.0.0.1';
const AGENT_VERSION = '1.0.0';
const WORKSPACE_DIR = path.resolve(process.env.NICE_AGENT_WORKSPACE || path.join(os.homedir(), 'NiceAppFactoryWorkspace'));
const BACKUP_DIR = path.resolve(path.join(WORKSPACE_DIR, '_backups'));
const MODELS_DIR = path.resolve(process.env.NICE_AGENT_MODELS_DIR || path.join(WORKSPACE_DIR, '_models'));
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const OLLAMA_BASE_DEFAULT = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
const LLAMACPP_BASE_DEFAULT = process.env.LLAMACPP_BASE_URL || 'http://127.0.0.1:8080';

const AUTH_TOKEN =
  (process.env.NICE_AGENT_TOKEN || '').trim() ||
  crypto.randomBytes(32).toString('hex');

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,48}$/;
const SERIAL_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const PKG_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const AVD_RE = /^[A-Za-z0-9._-]{1,64}$/;
const BACKUP_ID_RE = /^[a-z0-9][a-z0-9._-]{1,80}$/;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  const extra = (process.env.NICE_AGENT_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.includes(origin)) return true;
  if (origin === 'capacitor://localhost' || origin === 'https://localhost') return true;
  try {
    const u = new URL(origin);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return true;
    }
    if (u.protocol === 'https:' && (u.hostname.endsWith('.onrender.com') || u.hostname.endsWith('.run.app'))) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function isLoopbackUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
  } catch {
    return false;
  }
}

function safeResolveInside(baseDir, relPath) {
  if (typeof relPath !== 'string' || !relPath.trim() || relPath.includes('\0')) {
    throw new Error('Invalid relative path.');
  }
  const normalizedInput = relPath.replace(/\\/g, '/');
  if (
    path.isAbsolute(relPath) ||
    normalizedInput.startsWith('/') ||
    /^[A-Za-z]:/.test(normalizedInput)
  ) {
    throw new Error('Absolute paths are not allowed.');
  }
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, normalizedInput);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal rejected.');
  }
  return resolved;
}

function timingSafeBearerMatch(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = Buffer.from(authHeader.slice(7).trim(), 'utf8');
  const expected = Buffer.from(AUTH_TOKEN, 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

function sendJson(req, res, statusCode, payload) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request payload exceeds limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });
    req.on('error', reject);
  });
}

async function runTool(cmd, args = [], opts = {}) {
  try {
    const res = await execFileAsync(cmd, args, {
      shell: false,
      windowsHide: true,
      timeout: opts.timeout || 15000,
      maxBuffer: opts.maxBuffer || 8 * 1024 * 1024,
      cwd: opts.cwd,
      env: opts.env || process.env,
      encoding: opts.encoding || 'utf8',
    });
    return {
      ok: true,
      stdout: String(res.stdout || ''),
      stderr: String(res.stderr || ''),
      exitCode: 0,
    };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || err?.message || 'Command failed'),
      exitCode: typeof err?.code === 'number' ? err.code : -1,
      missing: err?.code === 'ENOENT',
    };
  }
}

function detectAndroidSdkPath() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Android', 'Sdk')
      : null,
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Android', 'sdk')
      : path.join(os.homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function resolveBinary(name, sdkDir) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const bat = process.platform === 'win32' ? `${name}.bat` : name;
  if (sdkDir) {
    const platformTool = path.join(sdkDir, 'platform-tools', exe);
    if (fs.existsSync(platformTool)) return platformTool;
    const emulatorBin = path.join(sdkDir, 'emulator', exe);
    if (fs.existsSync(emulatorBin)) return emulatorBin;
    const cmdlineLatest = path.join(sdkDir, 'cmdline-tools', 'latest', 'bin', bat);
    if (fs.existsSync(cmdlineLatest)) return cmdlineLatest;
  }
  return name;
}

function getGradleCacheDir() {
  const gradleHome = process.env.GRADLE_USER_HOME || path.join(os.homedir(), '.gradle');
  return path.join(gradleHome, 'caches');
}

async function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const data = await fsp.readFile(filePath);
  hash.update(data);
  return hash.digest('hex');
}

function detectTermuxEnvironment() {
  const termuxPrefix = '/data/data/com.termux/files/usr';
  const isTermux = Boolean(process.env.TERMUX_VERSION) || fs.existsSync(termuxPrefix);
  const arm64Aapt2 = isTermux ? path.join(termuxPrefix, 'bin', 'aapt2') : '';
  const hasAapt2 = Boolean(arm64Aapt2 && fs.existsSync(arm64Aapt2));
  return {
    isTermux,
    aapt2OverridePath: hasAapt2 ? arm64Aapt2 : null,
  };
}

async function checkEnvironmentReadiness() {
  const termux = detectTermuxEnvironment();
  const sdkDir = detectAndroidSdkPath();
  const adbBin = resolveBinary('adb', sdkDir);
  const emulatorBin = resolveBinary('emulator', sdkDir);
  const gradleBin = process.platform === 'win32' ? 'gradle.bat' : 'gradle';

  const [javaRes, javacRes, adbRes, emuRes, gradleRes] = await Promise.all([
    runTool('java', ['-version'], { timeout: 8000 }),
    runTool('javac', ['-version'], { timeout: 8000 }),
    runTool(adbBin, ['version'], { timeout: 8000 }),
    runTool(emulatorBin, ['-list-avds'], { timeout: 8000 }),
    runTool(gradleBin, ['--version'], { timeout: 10000 }),
  ]);

  const javaVersionText = (javaRes.stderr || javaRes.stdout).split('\n')[0]?.trim() || '';
  const gradleCacheDir = getGradleCacheDir();
  const hasGradleCache = fs.existsSync(gradleCacheDir);
  let gradleCacheEntries = 0;
  if (hasGradleCache) {
    try {
      gradleCacheEntries = fs.readdirSync(gradleCacheDir).length;
    } catch {
      gradleCacheEntries = 0;
    }
  }

  const components = [
    {
      id: 'jdk',
      name: 'JDK (java / javac)',
      state: javaRes.ok && javacRes.ok ? 'READY' : javaRes.ok ? 'PARTIALLY READY' : 'NOT READY',
      detail: javaRes.ok ? javaVersionText || 'Java detected' : 'JDK not found in PATH. Install JDK 17 (Temurin) and set JAVA_HOME.',
    },
    {
      id: 'android-sdk',
      name: 'Android SDK',
      state: sdkDir ? 'READY' : 'NOT READY',
      detail: sdkDir || 'ANDROID_HOME / ANDROID_SDK_ROOT not found.',
    },
    {
      id: 'gradle',
      name: 'Gradle CLI',
      state: gradleRes.ok ? 'READY' : 'NOT READY',
      detail: gradleRes.ok
        ? (gradleRes.stdout.split('\n').find((l) => l.includes('Gradle ')) || 'Gradle detected').trim()
        : 'Gradle not found in PATH. Install Gradle 8.7+ or include gradlew in the project.',
    },
    {
      id: 'gradle-cache',
      name: 'Offline Dependency Cache',
      state: hasGradleCache && gradleCacheEntries > 0 ? 'READY' : 'NOT READY',
      detail: hasGradleCache ? `${gradleCacheDir} (${gradleCacheEntries} cache folder(s))` : 'No local Gradle cache found yet (run one online build first).',
    },
    {
      id: 'adb',
      name: 'ADB (Real Device Testing)',
      state: adbRes.ok ? 'READY' : 'NOT READY',
      detail: adbRes.ok ? (adbRes.stdout.split('\n')[0] || 'ADB ready').trim() : 'ADB not found. Install Android platform-tools.',
    },
    {
      id: 'emulator',
      name: 'Android Emulator',
      state: emuRes.ok && emuRes.stdout.trim().length > 0 ? 'READY' : emuRes.ok ? 'PARTIALLY READY' : 'NOT READY',
      detail: emuRes.ok
        ? emuRes.stdout.trim()
          ? `AVDs: ${emuRes.stdout.trim().split(/\r?\n/).join(', ')}`
          : 'Emulator binary available, no AVDs created.'
        : 'Emulator not installed or not in PATH.',
    },
  ];

  if (termux.isTermux) {
    components.push({
      id: 'termux-aapt2',
      name: 'Termux ARM64 aapt2 Override',
      state: termux.aapt2OverridePath ? 'READY' : 'NOT READY',
      detail: termux.aapt2OverridePath
        ? `Using native phone binary: ${termux.aapt2OverridePath}`
        : 'Install ARM64 aapt2 in Termux: pkg install aapt2',
    });
  }

  const allCoreReady =
    javaRes.ok && javacRes.ok && Boolean(sdkDir) && gradleRes.ok && hasGradleCache && gradleCacheEntries > 0;
  const anyReady = components.some((c) => c.state === 'READY');

  return {
    agentVersion: AGENT_VERSION,
    platform: process.platform,
    runtime: termux.isTermux ? 'termux-android' : process.platform,
    isTermux: termux.isTermux,
    aapt2OverridePath: termux.aapt2OverridePath,
    totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeRamMb: Math.round(os.freemem() / (1024 * 1024)),
    arch: process.arch,
    nodeVersion: process.version,
    workspaceDir: WORKSPACE_DIR,
    modelsDir: MODELS_DIR,
    sdkDir,
    overallOfflineBuild: allCoreReady ? 'READY' : anyReady ? 'PARTIALLY READY' : 'NOT READY',
    components,
  };
}

async function copyDirRecursive(src, dst) {
  await fsp.mkdir(dst, { recursive: true });
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'build' || entry.name === '.gradle') continue;
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      await copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      await fsp.copyFile(srcPath, dstPath);
    }
  }
}

async function backupProject(slug, label = 'manual') {
  const projectDir = safeResolveInside(WORKSPACE_DIR, slug);
  if (!fs.existsSync(projectDir)) return null;
  const safeLabel = String(label).toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 24) || 'backup';
  const backupId = `${slug}-${safeLabel}-${Date.now()}`;
  const targetDir = safeResolveInside(BACKUP_DIR, backupId);
  await copyDirRecursive(projectDir, targetDir);
  return { backupId, path: targetDir, createdAt: new Date().toISOString() };
}

async function fetchWithTimeout(url, init = {}, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function discoverLocalAiProviders(ollamaBase, llamacppBase) {
  const safeOllama = isLoopbackUrl(ollamaBase) ? ollamaBase.replace(/\/+$/, '') : OLLAMA_BASE_DEFAULT;
  const safeLlama = isLoopbackUrl(llamacppBase) ? llamacppBase.replace(/\/+$/, '') : LLAMACPP_BASE_DEFAULT;

  const providers = [];

  // 1. Ollama discovery
  try {
    const res = await fetchWithTimeout(`${safeOllama}/api/tags`, {}, 2500);
    if (res.ok) {
      const data = await res.json();
      const models = Array.isArray(data?.models) ? data.models.map((m) => m.name).filter(Boolean) : [];
      providers.push({ id: 'ollama', name: 'Ollama', baseUrl: safeOllama, online: true, models });
    } else {
      providers.push({ id: 'ollama', name: 'Ollama', baseUrl: safeOllama, online: false, models: [], error: `HTTP ${res.status}` });
    }
  } catch (err) {
    providers.push({ id: 'ollama', name: 'Ollama', baseUrl: safeOllama, online: false, models: [], error: err?.name === 'AbortError' ? 'Timeout' : 'Not running' });
  }

  // 2. llama.cpp server discovery
  try {
    const res = await fetchWithTimeout(`${safeLlama}/v1/models`, {}, 2500);
    if (res.ok) {
      const data = await res.json();
      const models = Array.isArray(data?.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
      providers.push({ id: 'llamacpp', name: 'llama.cpp', baseUrl: safeLlama, online: true, models });
    } else {
      providers.push({ id: 'llamacpp', name: 'llama.cpp', baseUrl: safeLlama, online: false, models: [], error: `HTTP ${res.status}` });
    }
  } catch (err) {
    providers.push({ id: 'llamacpp', name: 'llama.cpp', baseUrl: safeLlama, online: false, models: [], error: err?.name === 'AbortError' ? 'Timeout' : 'Not running' });
  }

  return providers;
}

function parseCrashesFromLogcat(logText) {
  const lines = logText.split(/\r?\n/);
  const crashes = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      line.includes('FATAL EXCEPTION') ||
      line.includes('AndroidRuntime:') && (line.includes('Exception') || line.includes('Error')) ||
      line.includes('SecurityException') ||
      line.includes('NullPointerException') ||
      line.includes('OutOfMemoryError')
    ) {
      crashes.push({ lineNumber: i + 1, text: line.trim() });
    }
  }
  return crashes;
}

async function runLocalInference({ provider, model, prompt, systemPrompt, maxContextChars, ollamaBase, llamacppBase }) {
  const safeMaxChars = Math.min(Math.max(Number(maxContextChars) || 12000, 1000), 48000);
  const clippedPrompt = String(prompt || '').slice(0, safeMaxChars);
  const clippedSystem = String(systemPrompt || 'You are a concise native Android engineering assistant.').slice(0, 4000);

  const providers = await discoverLocalAiProviders(ollamaBase, llamacppBase);
  const ordered =
    provider === 'ollama'
      ? providers.filter((p) => p.id === 'ollama')
      : provider === 'llamacpp'
        ? providers.filter((p) => p.id === 'llamacpp')
        : providers.filter((p) => p.online);

  const chosen = ordered.find((p) => p.online);
  if (!chosen) {
    return { ok: false, error: 'No local AI runtime is currently reachable (start Ollama or llama.cpp server).' };
  }

  const chosenModel = model || chosen.models[0] || (chosen.id === 'ollama' ? 'qwen2.5-coder:7b' : 'local-model');

  if (chosen.id === 'ollama') {
    const res = await fetchWithTimeout(
      `${chosen.baseUrl}/api/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: chosenModel,
          stream: false,
          messages: [
            { role: 'system', content: clippedSystem },
            { role: 'user', content: clippedPrompt },
          ],
        }),
      },
      60000
    );
    if (!res.ok) return { ok: false, error: `Ollama returned HTTP ${res.status}` };
    const data = await res.json();
    return {
      ok: true,
      provider: 'ollama',
      model: chosenModel,
      output: String(data?.message?.content || ''),
    };
  }

  const res = await fetchWithTimeout(
    `${chosen.baseUrl}/v1/chat/completions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: chosenModel,
        stream: false,
        messages: [
          { role: 'system', content: clippedSystem },
          { role: 'user', content: clippedPrompt },
        ],
      }),
    },
    60000
  );
  if (!res.ok) return { ok: false, error: `llama.cpp returned HTTP ${res.status}` };
  const data = await res.json();
  return {
    ok: true,
    provider: 'llamacpp',
    model: chosenModel,
    output: String(data?.choices?.[0]?.message?.content || ''),
  };
}

function createServer() {
  return http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (req.method === 'OPTIONS') {
      if (!origin || !isAllowedOrigin(origin)) {
        res.statusCode = 403;
        res.end();
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.statusCode = 204;
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    const pathname = reqUrl.pathname;

    // Public liveness check only
    if (req.method === 'GET' && pathname === '/health') {
      sendJson(req, res, 200, {
        ok: true,
        service: 'nice-local-developer-agent',
        version: AGENT_VERSION,
        platform: process.platform,
      });
      return;
    }

    // Strict Bearer auth for every operational route
    if (!timingSafeBearerMatch(req.headers.authorization)) {
      sendJson(req, res, 401, { error: 'Unauthorized. Provide the Local Developer Agent Bearer token.' });
      return;
    }

    try {
      if (req.method === 'GET' && pathname === '/env/readiness') {
        const report = await checkEnvironmentReadiness();
        sendJson(req, res, 200, report);
        return;
      }

      if (req.method === 'GET' && pathname === '/build/cache-info') {
        const cacheDir = getGradleCacheDir();
        const exists = fs.existsSync(cacheDir);
        const folders = exists ? await fsp.readdir(cacheDir) : [];
        sendJson(req, res, 200, { cacheDir, exists, folders });
        return;
      }

      if (req.method === 'GET' && pathname === '/projects') {
        await fsp.mkdir(WORKSPACE_DIR, { recursive: true });
        const entries = await fsp.readdir(WORKSPACE_DIR, { withFileTypes: true });
        const projects = entries
          .filter((e) => e.isDirectory() && !e.name.startsWith('_') && SLUG_RE.test(e.name))
          .map((e) => e.name);
        sendJson(req, res, 200, { workspaceDir: WORKSPACE_DIR, projects });
        return;
      }

      if (req.method === 'POST' && pathname === '/projects/sync') {
        const body = await readJsonBody(req);
        const slug = String(body.slug || '').trim().toLowerCase();
        const files = Array.isArray(body.files) ? body.files : [];
        if (!SLUG_RE.test(slug)) {
          sendJson(req, res, 400, { error: 'Invalid project slug.' });
          return;
        }
        if (files.length === 0 || files.length > 400) {
          sendJson(req, res, 400, { error: 'Provide 1 to 400 project files.' });
          return;
        }
        const projectDir = safeResolveInside(WORKSPACE_DIR, slug);
        const backup = fs.existsSync(projectDir) ? await backupProject(slug, 'pre-sync') : null;
        await fsp.mkdir(projectDir, { recursive: true });

        let written = 0;
        for (const f of files) {
          if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') continue;
          const dest = safeResolveInside(projectDir, f.path);
          await fsp.mkdir(path.dirname(dest), { recursive: true });
          await fsp.writeFile(dest, f.content, 'utf8');
          written += 1;
        }
        sendJson(req, res, 200, { ok: true, slug, projectDir, written, backup });
        return;
      }

      if (req.method === 'POST' && /^\/projects\/[a-z0-9-]+\/backup$/.test(pathname)) {
        const slug = pathname.split('/')[2];
        const body = await readJsonBody(req);
        const backup = await backupProject(slug, body.label || 'manual');
        if (!backup) {
          sendJson(req, res, 404, { error: 'Project not found locally.' });
          return;
        }
        sendJson(req, res, 200, { ok: true, backup });
        return;
      }

      if (req.method === 'GET' && /^\/projects\/[a-z0-9-]+\/backups$/.test(pathname)) {
        const slug = pathname.split('/')[2];
        await fsp.mkdir(BACKUP_DIR, { recursive: true });
        const entries = await fsp.readdir(BACKUP_DIR, { withFileTypes: true });
        const backups = entries
          .filter((e) => e.isDirectory() && e.name.startsWith(`${slug}-`))
          .map((e) => e.name)
          .sort()
          .reverse();
        sendJson(req, res, 200, { slug, backups });
        return;
      }

      if (req.method === 'POST' && /^\/projects\/[a-z0-9-]+\/restore$/.test(pathname)) {
        const slug = pathname.split('/')[2];
        const body = await readJsonBody(req);
        const backupId = String(body.backupId || '');
        if (!BACKUP_ID_RE.test(backupId) || !backupId.startsWith(`${slug}-`)) {
          sendJson(req, res, 400, { error: 'Invalid backupId for this project.' });
          return;
        }
        const srcBackup = safeResolveInside(BACKUP_DIR, backupId);
        if (!fs.existsSync(srcBackup)) {
          sendJson(req, res, 404, { error: 'Backup not found.' });
          return;
        }
        await backupProject(slug, 'pre-restore');
        const dstDir = safeResolveInside(WORKSPACE_DIR, slug);
        await copyDirRecursive(srcBackup, dstDir);
        sendJson(req, res, 200, { ok: true, slug, restoredFrom: backupId });
        return;
      }

      if (req.method === 'POST' && pathname === '/build/compile') {
        const body = await readJsonBody(req);
        const slug = String(body.slug || '').trim().toLowerCase();
        const artifactType = ['apk_debug', 'apk_release', 'aab'].includes(body.artifactType)
          ? body.artifactType
          : 'apk_debug';
        const offline = Boolean(body.offline);
        const runTests = body.runTests !== false;

        if (!SLUG_RE.test(slug)) {
          sendJson(req, res, 400, { error: 'Invalid project slug.' });
          return;
        }
        const projectDir = safeResolveInside(WORKSPACE_DIR, slug);
        if (!fs.existsSync(projectDir)) {
          sendJson(req, res, 404, { error: 'Project not synced locally yet.' });
          return;
        }

        const sdkDir = detectAndroidSdkPath();
        if (sdkDir) {
          await fsp.writeFile(
            path.join(projectDir, 'local.properties'),
            `sdk.dir=${sdkDir.replace(/\\/g, '\\\\')}\n`,
            'utf8'
          );
        }

        const termux = detectTermuxEnvironment();
        const gradleBin = process.platform === 'win32' ? 'gradle.bat' : 'gradle';
        const tasks = [];
        if (runTests) tasks.push('testDebugUnitTest');
        tasks.push(
          artifactType === 'aab'
            ? 'bundleRelease'
            : artifactType === 'apk_release'
              ? 'assembleRelease'
              : 'assembleDebug'
        );
        const args = [...tasks, '--no-daemon', '--stacktrace'];
        if (termux.aapt2OverridePath) {
          args.push(`-Pandroid.aapt2FromMavenOverride=${termux.aapt2OverridePath}`);
        }
        if (offline) args.push('--offline');

        const buildRes = await runTool(gradleBin, args, {
          cwd: projectDir,
          timeout: 15 * 60 * 1000,
          maxBuffer: 24 * 1024 * 1024,
        });

        let artifactPath = null;
        let sha256 = null;
        if (buildRes.ok) {
          const candidateRel =
            artifactType === 'aab'
              ? 'app/build/outputs/bundle/release/app-release.aab'
              : artifactType === 'apk_release'
                ? 'app/build/outputs/apk/release/app-release-unsigned.apk'
                : 'app/build/outputs/apk/debug/app-debug.apk';
          const candidate = safeResolveInside(projectDir, candidateRel);
          if (fs.existsSync(candidate)) {
            artifactPath = candidateRel;
            sha256 = await computeFileSha256(candidate);
          }
        }

        sendJson(req, res, buildRes.ok ? 200 : 500, {
          ok: buildRes.ok,
          artifactType,
          offline,
          artifactPath,
          sha256,
          exitCode: buildRes.exitCode,
          logs: `${buildRes.stdout}\n${buildRes.stderr}`.slice(-32000),
        });
        return;
      }

      // Local AI provider discovery & inference
      if (req.method === 'GET' && pathname === '/ai/providers') {
        const ollamaBase = reqUrl.searchParams.get('ollamaBase') || OLLAMA_BASE_DEFAULT;
        const llamacppBase = reqUrl.searchParams.get('llamacppBase') || LLAMACPP_BASE_DEFAULT;
        const providers = await discoverLocalAiProviders(ollamaBase, llamacppBase);
        sendJson(req, res, 200, { providers });
        return;
      }

      if (req.method === 'POST' && pathname === '/ai/infer') {
        const body = await readJsonBody(req);
        const result = await runLocalInference({
          provider: body.provider || 'auto',
          model: body.model,
          prompt: body.prompt,
          systemPrompt: body.systemPrompt,
          maxContextChars: body.maxContextChars,
          ollamaBase: body.ollamaBase || OLLAMA_BASE_DEFAULT,
          llamacppBase: body.llamacppBase || LLAMACPP_BASE_DEFAULT,
        });
        sendJson(req, res, result.ok ? 200 : 503, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/ai/model/verify') {
        const body = await readJsonBody(req);
        const relFile = String(body.fileName || '').trim();
        const expectedSha = String(body.expectedSha256 || '').trim().toLowerCase();
        const target = safeResolveInside(MODELS_DIR, relFile);
        if (!fs.existsSync(target)) {
          sendJson(req, res, 404, { error: 'Model file not found in models directory.' });
          return;
        }
        const actualSha256 = await computeFileSha256(target);
        sendJson(req, res, 200, {
          ok: true,
          fileName: relFile,
          actualSha256,
          matches: expectedSha ? actualSha256 === expectedSha : null,
        });
        return;
      }

      // ADB & Emulator endpoints
      if (req.method === 'GET' && pathname === '/adb/devices') {
        const adbBin = resolveBinary('adb', detectAndroidSdkPath());
        const out = await runTool(adbBin, ['devices', '-l'], { timeout: 10000 });
        if (!out.ok) {
          sendJson(req, res, 503, { ok: false, error: out.missing ? 'ADB not installed.' : out.stderr, devices: [] });
          return;
        }
        const devices = out.stdout
          .split(/\r?\n/)
          .slice(1)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => {
            const [serial, state, ...rest] = line.split(/\s+/);
            const meta = rest.join(' ');
            const model = meta.match(/model:([^\s]+)/)?.[1] || '';
            return { serial, state, model, raw: line };
          });
        sendJson(req, res, 200, { ok: true, devices });
        return;
      }

      if (req.method === 'GET' && pathname === '/adb/device-info') {
        const serial = reqUrl.searchParams.get('serial') || '';
        if (!SERIAL_RE.test(serial)) {
          sendJson(req, res, 400, { error: 'Invalid device serial.' });
          return;
        }
        const adbBin = resolveBinary('adb', detectAndroidSdkPath());
        const [model, release, sdk, abi] = await Promise.all([
          runTool(adbBin, ['-s', serial, 'shell', 'getprop', 'ro.product.model']),
          runTool(adbBin, ['-s', serial, 'shell', 'getprop', 'ro.build.version.release']),
          runTool(adbBin, ['-s', serial, 'shell', 'getprop', 'ro.build.version.sdk']),
          runTool(adbBin, ['-s', serial, 'shell', 'getprop', 'ro.product.cpu.abi']),
        ]);
        sendJson(req, res, 200, {
          ok: true,
          serial,
          model: model.stdout.trim(),
          androidVersion: release.stdout.trim(),
          sdkInt: sdk.stdout.trim(),
          abi: abi.stdout.trim(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/adb/install') {
        const body = await readJsonBody(req);
        const serial = String(body.serial || '');
        const slug = String(body.slug || '').trim().toLowerCase();
        const relApk = String(body.apkPath || 'app/build/outputs/apk/debug/app-debug.apk');
        if (!SERIAL_RE.test(serial) || !SLUG_RE.test(slug)) {
          sendJson(req, res, 400, { error: 'Invalid serial or project slug.' });
          return;
        }
        const projectDir = safeResolveInside(WORKSPACE_DIR, slug);
        const apkFile = safeResolveInside(projectDir, relApk);
        if (!fs.existsSync(apkFile)) {
          sendJson(req, res, 404, { error: `APK not found: ${relApk}` });
          return;
        }
        const adbBin = resolveBinary('adb', detectAndroidSdkPath());
        const out = await runTool(adbBin, ['-s', serial, 'install', '-r', apkFile], { timeout: 120000 });
        sendJson(req, res, out.ok ? 200 : 500, { ok: out.ok, output: `${out.stdout}\n${out.stderr}`.trim() });
        return;
      }

      if (req.method === 'POST' && pathname === '/adb/launch') {
        const body = await readJsonBody(req);
        const serial = String(body.serial || '');
        const packageName = String(body.packageName || '');
        if (!SERIAL_RE.test(serial) || !PKG_RE.test(packageName)) {
          sendJson(req, res, 400, { error: 'Invalid device serial or packageName.' });
          return;
        }
        const adbBin = resolveBinary('adb', detectAndroidSdkPath());
        const out = await runTool(
          adbBin,
          ['-s', serial, 'shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'],
          { timeout: 15000 }
        );
        sendJson(req, res, out.ok ? 200 : 500, { ok: out.ok, output: `${out.stdout}\n${out.stderr}`.trim() });
        return;
      }

      if (req.method === 'POST' && pathname === '/adb/logcat') {
        const body = await readJsonBody(req);
        const serial = String(body.serial || '');
        const lines = Math.min(Math.max(Number(body.lines) || 200, 20), 1000);
        if (!SERIAL_RE.test(serial)) {
          sendJson(req, res, 400, { error: 'Invalid device serial.' });
          return;
        }
        const adbBin = resolveBinary('adb', detectAndroidSdkPath());
        const out = await runTool(adbBin, ['-s', serial, 'logcat', '-d', '-t', String(lines)], { timeout: 15000 });
        const logText = `${out.stdout}\n${out.stderr}`.trim();
        sendJson(req, res, out.ok ? 200 : 500, {
          ok: out.ok,
          logs: logText,
          crashes: parseCrashesFromLogcat(logText),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/adb/screenshot') {
        const body = await readJsonBody(req);
        const serial = String(body.serial || '');
        if (!SERIAL_RE.test(serial)) {
          sendJson(req, res, 400, { error: 'Invalid device serial.' });
          return;
        }
        const adbBin = resolveBinary('adb', detectAndroidSdkPath());
        try {
          const { stdout } = await execFileAsync(adbBin, ['-s', serial, 'exec-out', 'screencap', '-p'], {
            shell: false,
            windowsHide: true,
            timeout: 15000,
            encoding: 'buffer',
            maxBuffer: 16 * 1024 * 1024,
          });
          sendJson(req, res, 200, {
            ok: true,
            mimeType: 'image/png',
            imageBase64: stdout.toString('base64'),
          });
        } catch (err) {
          sendJson(req, res, 500, { ok: false, error: err?.message || 'Screenshot capture failed.' });
        }
        return;
      }

      if (req.method === 'POST' && pathname === '/adb/uninstall') {
        const body = await readJsonBody(req);
        if (body.confirmUninstall !== true) {
          sendJson(req, res, 400, { error: 'Explicit user confirmation (confirmUninstall: true) required.' });
          return;
        }
        const serial = String(body.serial || '');
        const packageName = String(body.packageName || '');
        if (!SERIAL_RE.test(serial) || !PKG_RE.test(packageName)) {
          sendJson(req, res, 400, { error: 'Invalid device serial or packageName.' });
          return;
        }
        const adbBin = resolveBinary('adb', detectAndroidSdkPath());
        const out = await runTool(adbBin, ['-s', serial, 'uninstall', packageName], { timeout: 30000 });
        sendJson(req, res, out.ok ? 200 : 500, { ok: out.ok, output: `${out.stdout}\n${out.stderr}`.trim() });
        return;
      }

      if (req.method === 'GET' && pathname === '/emulator/avds') {
        const emulatorBin = resolveBinary('emulator', detectAndroidSdkPath());
        const out = await runTool(emulatorBin, ['-list-avds'], { timeout: 10000 });
        const avds = out.ok
          ? out.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
          : [];
        sendJson(req, res, out.ok ? 200 : 503, { ok: out.ok, avds, error: out.ok ? undefined : out.stderr });
        return;
      }

      if (req.method === 'POST' && pathname === '/emulator/start') {
        const body = await readJsonBody(req);
        const avd = String(body.avd || '');
        if (!AVD_RE.test(avd)) {
          sendJson(req, res, 400, { error: 'Invalid AVD name.' });
          return;
        }
        const emulatorBin = resolveBinary('emulator', detectAndroidSdkPath());
        const child = spawn(emulatorBin, ['-avd', avd], {
          shell: false,
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        sendJson(req, res, 200, { ok: true, avd, started: true });
        return;
      }

      sendJson(req, res, 404, { error: 'Route not found.' });
    } catch (err) {
      sendJson(req, res, 500, { error: err instanceof Error ? err.message : 'Internal agent error.' });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`Nice Local Developer Agent v${AGENT_VERSION} listening on http://${HOST}:${PORT}`);
    console.log(`Workspace: ${WORKSPACE_DIR}`);
    console.log(`Auth Token (paste into Nice App Factory > Pro Engine > Local PC & ADB):`);
    console.log(AUTH_TOKEN);
  });
}

export { createServer, AUTH_TOKEN, checkEnvironmentReadiness, parseCrashesFromLogcat, safeResolveInside, isLoopbackUrl };
