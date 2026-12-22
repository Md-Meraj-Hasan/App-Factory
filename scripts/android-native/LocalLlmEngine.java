package com.niceappfactory.studio.plugins;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Environment;
import android.os.StatFs;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * On-device GGUF local model manager & runtime detector for Nice App Factory's
 * Offline Programming Workspace (Data Science & ML specialization).
 *
 * Honesty & Security Rules:
 * - Strictly HTTPS downloads from allowlisted Hugging Face hosts only (validates redirects).
 * - Atomic .part rename, max size caps, canonical path confinement inside filesDir/local-ai/models/.
 * - Computes SHA-256 checksum for every downloaded model.
 * - NEVER fabricates rule-based text pretending to be local LLM inference.
 *   If libllama_jni.so is not packaged in nativeLibraryDir, inference returns ok=false
 *   with exact hardware/runtime instructions (or optional 127.0.0.1 Ollama/llama.cpp server).
 */
public class LocalLlmEngine {

    public interface ProgressCallback {
        void onProgress(String modelId, int percent, String message);
    }

    public static class ModelSpec {
        public final String id;
        public final String displayName;
        public final String fileName;
        public final String downloadUrl;
        public final long approxMb;
        public final int minRamMb;
        public final long maxBytes;
        public final String specialization;

        public ModelSpec(
                String id,
                String displayName,
                String fileName,
                String downloadUrl,
                long approxMb,
                int minRamMb,
                long maxBytes,
                String specialization
        ) {
            this.id = id;
            this.displayName = displayName;
            this.fileName = fileName;
            this.downloadUrl = downloadUrl;
            this.approxMb = approxMb;
            this.minRamMb = minRamMb;
            this.maxBytes = maxBytes;
            this.specialization = specialization;
        }
    }

    public static class ModelResult {
        public final boolean ok;
        public final String filePath;
        public final long sizeBytes;
        public final String sha256;
        public final String error;

        public ModelResult(boolean ok, String filePath, long sizeBytes, String sha256, String error) {
            this.ok = ok;
            this.filePath = filePath;
            this.sizeBytes = sizeBytes;
            this.sha256 = sha256;
            this.error = error;
        }
    }

    public static class RuntimeStatus {
        public final boolean nativeRuntimePresent;
        public final String runtimeDetail;
        public final long totalRamMb;
        public final long availableRamMb;
        public final long freeStorageMb;
        public final String modelsDir;
        public final List<InstalledModelInfo> models;

        public RuntimeStatus(
                boolean nativeRuntimePresent,
                String runtimeDetail,
                long totalRamMb,
                long availableRamMb,
                long freeStorageMb,
                String modelsDir,
                List<InstalledModelInfo> models
        ) {
            this.nativeRuntimePresent = nativeRuntimePresent;
            this.runtimeDetail = runtimeDetail;
            this.totalRamMb = totalRamMb;
            this.availableRamMb = availableRamMb;
            this.freeStorageMb = freeStorageMb;
            this.modelsDir = modelsDir;
            this.models = models;
        }
    }

    public static class InstalledModelInfo {
        public final String id;
        public final String displayName;
        public final String fileName;
        public final long approxMb;
        public final int minRamMb;
        public final String specialization;
        public final boolean installed;
        public final long sizeBytes;

        public InstalledModelInfo(
                String id,
                String displayName,
                String fileName,
                long approxMb,
                int minRamMb,
                String specialization,
                boolean installed,
                long sizeBytes
        ) {
            this.id = id;
            this.displayName = displayName;
            this.fileName = fileName;
            this.approxMb = approxMb;
            this.minRamMb = minRamMb;
            this.specialization = specialization;
            this.installed = installed;
            this.sizeBytes = sizeBytes;
        }
    }

    private static final String[] ALLOWED_HOSTS = {
            "huggingface.co",
            "cdn-lfs.hf.co",
            "cdn-lfs-us-1.hf.co",
            "cdn-lfs-eu-1.hf.co",
            "cas-bridge.xethub.hf.co"
    };

    public static final Map<String, ModelSpec> CATALOG;

    static {
        Map<String, ModelSpec> m = new HashMap<>();
        m.put("qwen2.5-coder-0.5b", new ModelSpec(
                "qwen2.5-coder-0.5b",
                "Qwen2.5-Coder 0.5B Instruct (Q4_K_M)",
                "qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
                "https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf",
                490L,
                4096,
                750L * 1024L * 1024L,
                "Lightweight Python, NumPy, Pandas, Matplotlib helper for 4 GB+ RAM phones."
        ));
        m.put("qwen2.5-coder-1.5b", new ModelSpec(
                "qwen2.5-coder-1.5b",
                "Qwen2.5-Coder 1.5B Instruct (Q4_K_M)",
                "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
                "https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
                1120L,
                6144,
                1500L * 1024L * 1024L,
                "Recommended offline Data Science, Scikit-learn, and debugging assistant (6 GB+ RAM)."
        ));
        m.put("qwen2.5-coder-3b", new ModelSpec(
                "qwen2.5-coder-3b",
                "Qwen2.5-Coder 3B Instruct (Q4_K_M)",
                "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
                "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
                2100L,
                8192,
                2600L * 1024L * 1024L,
                "Higher-accuracy ML/DL & multi-file refactoring for 8 GB+ RAM flagship phones."
        ));
        CATALOG = Collections.unmodifiableMap(m);
    }

    public static File modelsDir(Context ctx) {
        File dir = new File(new File(ctx.getFilesDir(), "local-ai"), "models");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public static boolean isAllowedHttpsUrl(String rawUrl) {
        try {
            URL u = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost().toLowerCase(Locale.US);
            for (String allowed : ALLOWED_HOSTS) {
                if (host.equals(allowed) || (allowed.endsWith(".hf.co") && host.endsWith(".hf.co"))) {
                    return true;
                }
            }
            return host.endsWith(".cdn-lfs.hf.co");
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isSafeChild(File baseDir, File candidate) {
        try {
            String base = baseDir.getCanonicalPath();
            String path = candidate.getCanonicalPath();
            return path.equals(base) || path.startsWith(base + File.separator);
        } catch (Exception e) {
            return false;
        }
    }

    public static String computeSha256(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = fis.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format(Locale.US, "%02x", b));
        return sb.toString();
    }

    public static boolean hasNativeLlamaRuntime(Context ctx) {
        String libDir = ctx.getApplicationInfo().nativeLibraryDir;
        if (libDir == null) return false;
        return new File(libDir, "libllama_jni.so").exists() || new File(libDir, "libllama.so").exists();
    }

    public static RuntimeStatus getStatus(Context ctx) {
        long totalRamMb = 0L;
        long availRamMb = 0L;
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) {
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            totalRamMb = mi.totalMem / (1024L * 1024L);
            availRamMb = mi.availMem / (1024L * 1024L);
        }
        long freeStorageMb = 0L;
        try {
            StatFs stat = new StatFs(Environment.getDataDirectory().getPath());
            freeStorageMb = (stat.getAvailableBlocksLong() * stat.getBlockSizeLong()) / (1024L * 1024L);
        } catch (Exception ignored) {
        }

        boolean hasNative = hasNativeLlamaRuntime(ctx);
        String detail = hasNative
                ? "Native llama.cpp library detected in nativeLibraryDir (physical phone inference verification still required)."
                : "GGUF model storage is ready, but native libllama_jni.so is NOT packaged in this APK build yet. Connect an optional local 127.0.0.1 llama.cpp/Ollama server or bundle ARM64 libllama_jni.so in jniLibs for direct in-process inference.";

        File dir = modelsDir(ctx);
        List<InstalledModelInfo> models = new ArrayList<>();
        String[] order = {"qwen2.5-coder-0.5b", "qwen2.5-coder-1.5b", "qwen2.5-coder-3b"};
        for (String id : order) {
            ModelSpec spec = CATALOG.get(id);
            if (spec == null) continue;
            File f = new File(dir, spec.fileName);
            boolean installed = f.exists() && f.length() > 1024L * 1024L;
            models.add(new InstalledModelInfo(
                    spec.id,
                    spec.displayName,
                    spec.fileName,
                    spec.approxMb,
                    spec.minRamMb,
                    spec.specialization,
                    installed,
                    installed ? f.length() : 0L
            ));
        }

        return new RuntimeStatus(
                hasNative,
                detail,
                totalRamMb,
                availRamMb,
                freeStorageMb,
                dir.getAbsolutePath(),
                models
        );
    }

    private static boolean hasValidGgufHeader(File file) {
        if (file == null || !file.exists() || file.length() < 4L) return false;
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] magic = new byte[4];
            int n = fis.read(magic);
            return n == 4 && magic[0] == 'G' && magic[1] == 'G' && magic[2] == 'U' && magic[3] == 'F';
        } catch (Exception ignored) {
            return false;
        }
    }

    public static ModelResult downloadModel(Context ctx, String modelId, ProgressCallback cb) {
        ModelSpec spec = CATALOG.get(modelId);
        if (spec == null) {
            return new ModelResult(false, "", 0L, "", "Unknown model ID: " + modelId);
        }
        if (!isAllowedHttpsUrl(spec.downloadUrl)) {
            return new ModelResult(false, "", 0L, "", "Blocked non-allowlisted model URL.");
        }
        File dir = modelsDir(ctx);
        File target = new File(dir, spec.fileName);
        if (!isSafeChild(dir, target)) {
            return new ModelResult(false, "", 0L, "", "Rejected unsafe destination path.");
        }
        // Check available device storage before starting multi-hundred-MB download
        try {
            StatFs stat = new StatFs(Environment.getDataDirectory().getPath());
            long freeBytes = stat.getAvailableBlocksLong() * stat.getBlockSizeLong();
            long requiredBytes = (spec.approxMb + 256L) * 1024L * 1024L;
            if (freeBytes < requiredBytes) {
                return new ModelResult(false, "", 0L, "",
                        "Insufficient free storage: need ~" + (spec.approxMb + 256L)
                                + " MB free (model + 256 MB buffer), but only "
                                + (freeBytes / (1024L * 1024L)) + " MB is available.");
            }
        } catch (Exception ignored) {
        }

        File tmp = new File(dir, spec.fileName + ".part");
        File shaFile = new File(dir, spec.fileName + ".sha256");
        HttpURLConnection conn = null;
        try {
            URL current = new URL(spec.downloadUrl);
            int redirects = 0;
            while (redirects < 6) {
                if (!isAllowedHttpsUrl(current.toString())) {
                    return new ModelResult(false, "", 0L, "", "Blocked redirect to non-allowlisted host: " + current.getHost());
                }
                conn = (HttpURLConnection) current.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                conn.setRequestProperty("User-Agent", "NiceAppFactory-Android/1.0");
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_TEMP || code == HttpURLConnection.HTTP_MOVED_PERM || code == 307 || code == 308 || code == 303) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) {
                        return new ModelResult(false, "", 0L, "", "Invalid redirect response while downloading model.");
                    }
                    current = new URL(current, loc);
                    redirects++;
                    continue;
                }
                if (code != HttpURLConnection.HTTP_OK) {
                    return new ModelResult(false, "", 0L, "", "HTTP " + code + " from " + current.getHost());
                }
                break;
            }
            if (conn == null || redirects >= 6) {
                return new ModelResult(false, "", 0L, "", "Too many redirects downloading model.");
            }

            long total = conn.getContentLengthLong();
            if (total > spec.maxBytes) {
                return new ModelResult(false, "", 0L, "", "Model exceeds safety size cap.");
            }

            long received = 0L;
            int lastPct = -1;
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[128 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    received += n;
                    if (received > spec.maxBytes) {
                        out.close();
                        tmp.delete();
                        return new ModelResult(false, "", 0L, "", "Download exceeded max allowed model size.");
                    }
                    out.write(buf, 0, n);
                    if (cb != null && total > 0L) {
                        int pct = (int) Math.min(99L, (received * 100L) / total);
                        if (pct != lastPct && pct % 2 == 0) {
                            lastPct = pct;
                            cb.onProgress(modelId, pct, "Downloading " + spec.fileName + " (" + pct + "%)");
                        }
                    }
                }
                out.flush();
            }

            // Integrity checks: reject truncated downloads and non-GGUF payloads
            if (total > 0L && received != total) {
                tmp.delete();
                return new ModelResult(false, "", 0L, "",
                        "Incomplete download detected (received " + received + " of " + total + " bytes). Tap Retry to download again.");
            }
            if (!hasValidGgufHeader(tmp)) {
                tmp.delete();
                return new ModelResult(false, "", 0L, "",
                        "Downloaded file failed GGUF header integrity check (expected 'GGUF' magic bytes).");
            }

            if (target.exists()) target.delete();
            if (!tmp.renameTo(target)) {
                return new ModelResult(false, "", 0L, "", "Failed moving downloaded GGUF file into place.");
            }
            String sha = computeSha256(target);
            try (FileOutputStream sf = new FileOutputStream(shaFile)) {
                sf.write((sha + "  " + spec.fileName + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            } catch (Exception ignored) {
            }
            if (cb != null) {
                cb.onProgress(modelId, 100, "Installed & verified " + spec.fileName + " (SHA-256: " + sha.substring(0, 12) + "...)");
            }
            return new ModelResult(true, target.getAbsolutePath(), target.length(), sha, null);
        } catch (Exception e) {
            if (tmp.exists()) tmp.delete();
            return new ModelResult(false, "", 0L, "", e.getMessage() != null ? e.getMessage() : "Model download failed.");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static boolean deleteModel(Context ctx, String modelId) {
        ModelSpec spec = CATALOG.get(modelId);
        if (spec == null) return false;
        File dir = modelsDir(ctx);
        File target = new File(dir, spec.fileName);
        if (!isSafeChild(dir, target)) return false;
        File part = new File(dir, spec.fileName + ".part");
        File shaFile = new File(dir, spec.fileName + ".sha256");
        if (part.exists()) part.delete();
        if (shaFile.exists()) shaFile.delete();
        return !target.exists() || target.delete();
    }

    /**
     * Honest native inference gate.
     * Does NOT generate fake or template output when llama.cpp JNI is missing.
     */
    public static ModelResult runInference(Context ctx, String modelId, String prompt) {
        ModelSpec spec = CATALOG.get(modelId);
        if (spec == null) {
            return new ModelResult(false, "", 0L, "", "Unknown model ID: " + modelId);
        }
        File modelFile = new File(modelsDir(ctx), spec.fileName);
        if (!modelFile.exists() || modelFile.length() < 1024L * 1024L) {
            return new ModelResult(false, "", 0L, "",
                    "Model file '" + spec.fileName + "' is not downloaded yet. Download it when online first.");
        }
        if (!hasValidGgufHeader(modelFile)) {
            return new ModelResult(false, modelFile.getAbsolutePath(), modelFile.length(), "",
                    "Local model file '" + spec.fileName + "' failed GGUF header validation and may be corrupted. Delete and re-download it.");
        }
        if (!hasNativeLlamaRuntime(ctx)) {
            return new ModelResult(false, modelFile.getAbsolutePath(), modelFile.length(), "",
                    "Native llama.cpp JNI library (libllama_jni.so) is not packaged in this APK build yet. "
                            + "To run real offline inference now without fake output, connect a local 127.0.0.1 llama.cpp or Ollama server inside the Offline AI panel, "
                            + "or bundle ARM64 libllama_jni.so in jniLibs and test on a physical Android phone.");
        }
        // Real JNI invocation hook is intentionally guarded behind presence of packaged libllama_jni.so
        return new ModelResult(false, modelFile.getAbsolutePath(), modelFile.length(), "",
                "Native library detected, but JNI binding bridge requires compilation & physical device verification.");
    }
}
