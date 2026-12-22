package com.niceappfactory.studio.plugins;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Native Capacitor plugin for Nice App Factory's in-app Android build engine.
 * NO Termux, PC, or external terminal app is required.
 *
 * Uses Android-supported app-private storage (context.filesDir/build-engine/)
 * and nativeLibraryDir inspection (W^X compliant), SAF folder access for
 * internal/SD-card storage, FileProvider APK installs, and ApplicationExitInfo
 * crash diagnostics. Termux detection is optional for advanced developers only.
 */
@CapacitorPlugin(name = "MobileBuilder")
public class MobileBuilderPlugin extends Plugin {

    private static final String TERMUX_PKG = "com.termux";
    private static final String SHIZUKU_PKG = "moe.shizuku.privileged.api";
    private static final Pattern SAFE_SLUG = Pattern.compile("^[a-z0-9][a-z0-9-]{0,48}$");
    private static final Pattern SAFE_SLOT = Pattern.compile("^(jdk|sdk|compilers|gradle-cache|signer|aapt2)$");
    private static final Pattern SAFE_TEMP_SESSION = Pattern.compile("^[a-zA-Z0-9_-]{8,64}$");
    private static final Pattern SAFE_TEMP_FILE = Pattern.compile("^[a-zA-Z0-9._-]{1,80}$");
    private static final long DEFAULT_TEMP_TTL_MS = 6L * 60L * 60L * 1000L; // 6 hours fallback retention
    private static final int MAX_TEMP_FILE_BYTES = 4 * 1024 * 1024;
    private static final String TEMP_CLEAR_MSG = "Temporary screenshots and attachments have been cleared.";
    private static final Set<String> ACTIVE_TEMP_SESSIONS = Collections.synchronizedSet(new HashSet<>());

    private File tempSessionsRoot(Context ctx) {
        return new File(ctx.getCacheDir(), "ai-temp-sessions");
    }

    @Override
    public void load() {
        super.load();
        // Automatic launch crash-recovery cleanup for abandoned or expired temporary sessions
        try {
            sweepExpiredTempSessionsInternal(getContext(), DEFAULT_TEMP_TTL_MS);
        } catch (Exception ignored) {
            // Non-fatal on startup; retried on next launch or explicit sweep
        }
    }

    private File engineRoot(Context ctx) {
        return new File(ctx.getFilesDir(), "build-engine");
    }

    private File projectsRoot(Context ctx) {
        return new File(ctx.getFilesDir(), "projects");
    }

    private File latestLogFile(Context ctx) {
        return new File(new File(engineRoot(ctx), "logs"), "latest-build.log");
    }

    private boolean isPackageInstalled(String pkg) {
        try {
            getContext().getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    private boolean isSafeChild(File baseDir, File candidate) {
        try {
            String base = baseDir.getCanonicalPath();
            String path = candidate.getCanonicalPath();
            return path.equals(base) || path.startsWith(base + File.separator);
        } catch (Exception e) {
            return false;
        }
    }

    private long dirSizeBytes(File dir) {
        if (dir == null || !dir.exists()) return 0L;
        if (dir.isFile()) return dir.length();
        long sum = 0L;
        File[] children = dir.listFiles();
        if (children == null) return 0L;
        for (File f : children) {
            sum += dirSizeBytes(f);
        }
        return sum;
    }

    private int dirFileCount(File dir) {
        if (dir == null || !dir.exists()) return 0;
        if (dir.isFile()) return 1;
        int count = 0;
        File[] children = dir.listFiles();
        if (children == null) return 0;
        for (File f : children) {
            count += dirFileCount(f);
        }
        return count;
    }

    private String computeSha256(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = fis.read(buf)) > 0) {
                md.update(buf, 0, n);
            }
        }
        return bytesToHex(md.digest());
    }

    private static String bytesToHex(byte[] digest) {
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }

    private void appendBuildLog(Context ctx, String line) {
        try {
            File logFile = latestLogFile(ctx);
            File parent = logFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            String ts = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date());
            try (FileWriter fw = new FileWriter(logFile, true)) {
                fw.write("[" + ts + "] " + line + "\n");
            }
        } catch (Exception ignored) {
            // Do not crash logging
        }
    }

    private boolean hasNativeBinary(Context ctx, String name) {
        String libDir = ctx.getApplicationInfo().nativeLibraryDir;
        if (libDir == null) return false;
        File candidate = new File(libDir, name);
        return candidate.exists() && candidate.canExecute();
    }

    @PluginMethod
    public void getDeviceCapabilities(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("androidApi", Build.VERSION.SDK_INT);
        ret.put("androidVersion", Build.VERSION.RELEASE);
        ret.put("manufacturer", Build.MANUFACTURER);
        ret.put("model", Build.MODEL);
        ret.put("primaryAbi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown");
        ret.put("nativeLibDir", ctx.getApplicationInfo().nativeLibraryDir != null ? ctx.getApplicationInfo().nativeLibraryDir : "");

        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) {
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            ret.put("totalRamMb", mi.totalMem / (1024L * 1024L));
            ret.put("availableRamMb", mi.availMem / (1024L * 1024L));
            ret.put("lowMemory", mi.lowMemory);
        }

        try {
            StatFs stat = new StatFs(Environment.getDataDirectory().getPath());
            long freeBytes = stat.getAvailableBlocksLong() * stat.getBlockSizeLong();
            ret.put("freeStorageMb", freeBytes / (1024L * 1024L));
        } catch (Exception ignored) {
            ret.put("freeStorageMb", 0L);
        }

        // Optional advanced developer integrations only
        ret.put("termuxInstalled", isPackageInstalled(TERMUX_PKG));
        ret.put("shizukuInstalled", isPackageInstalled(SHIZUKU_PKG));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ret.put("canRequestPackageInstalls", ctx.getPackageManager().canRequestPackageInstalls());
        } else {
            ret.put("canRequestPackageInstalls", true);
        }

        JSArray exitReasons = new JSArray();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && am != null) {
            try {
                List<ApplicationExitInfo> reasons = am.getHistoricalProcessExitReasons(ctx.getPackageName(), 0, 5);
                for (ApplicationExitInfo info : reasons) {
                    JSObject item = new JSObject();
                    item.put("reason", info.getReason());
                    item.put("description", info.getDescription() != null ? info.getDescription() : "");
                    item.put("timestamp", info.getTimestamp());
                    item.put("pssKb", info.getPss());
                    exitReasons.put(item);
                }
            } catch (Exception ignored) {
                // Restricted on some OEM builds
            }
        }
        ret.put("recentExitReasons", exitReasons);
        call.resolve(ret);
    }

    @PluginMethod
    public void prepareEngineDirectories(PluginCall call) {
        Context ctx = getContext();
        File root = engineRoot(ctx);
        String[] subdirs = {"jdk", "sdk", "compilers", "gradle-cache", "signer", "aapt2", "logs", "exports"};
        JSArray created = new JSArray();
        for (String sub : subdirs) {
            File d = new File(root, sub);
            if (!d.exists()) d.mkdirs();
            created.put(d.getName());
        }
        File projRoot = projectsRoot(ctx);
        if (!projRoot.exists()) projRoot.mkdirs();

        appendBuildLog(ctx, "Initialized in-app build engine directories inside app-private filesDir (no Termux required).");

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("engineRoot", root.getAbsolutePath());
        ret.put("directories", created);
        call.resolve(ret);
    }

    @PluginMethod
    public void getNativeEngineStatus(PluginCall call) {
        Context ctx = getContext();
        File root = engineRoot(ctx);

        String[][] defs = {
            {"sdk", "Android SDK Platform (android.jar)", "jar"},
            {"compilers", "Kotlin / Java Compiler (ECJ / kotlinc JAR)", "jar"},
            {"jdk", "JDK Runtime / D8-R8 DEX Compiler", "jar"},
            {"signer", "APK Signer (apksig / debug keystore)", "jar"},
            {"gradle-cache", "Offline Maven / Gradle Dependency Cache", "dir"}
        };

        JSArray components = new JSArray();
        int installedCount = 0;

        for (String[] def : defs) {
            File slotDir = new File(root, def[0]);
            int filesCount = dirFileCount(slotDir);
            long sizeBytes = dirSizeBytes(slotDir);
            boolean installed = filesCount > 0 && sizeBytes > 0L;
            if (installed) installedCount++;

            JSObject c = new JSObject();
            c.put("id", def[0]);
            c.put("name", def[1]);
            c.put("installed", installed);
            c.put("fileCount", filesCount);
            c.put("sizeBytes", sizeBytes);
            c.put("path", slotDir.getAbsolutePath());
            components.put(c);
        }

        boolean hasNativeAapt2 = hasNativeBinary(ctx, "libaapt2.so");
        JSObject aapt2Comp = new JSObject();
        aapt2Comp.put("id", "aapt2");
        aapt2Comp.put("name", "Bundled Native AAPT2 (nativeLibraryDir)");
        aapt2Comp.put("installed", hasNativeAapt2);
        aapt2Comp.put("fileCount", hasNativeAapt2 ? 1 : 0);
        aapt2Comp.put("sizeBytes", 0L);
        aapt2Comp.put("path", ctx.getApplicationInfo().nativeLibraryDir != null ? ctx.getApplicationInfo().nativeLibraryDir : "");
        components.put(aapt2Comp);

        JSObject ret = new JSObject();
        ret.put("initialized", root.exists());
        ret.put("engineRoot", root.getAbsolutePath());
        ret.put("hasNativeAapt2", hasNativeAapt2);
        ret.put("installedCount", installedCount + (hasNativeAapt2 ? 1 : 0));
        ret.put("totalCount", defs.length + 1);
        ret.put("wxPolicyNote", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? "Android 10+ W^X policy active: native executables must ship in jniLibs (nativeLibraryDir); pure-data JARs load safely from filesDir."
                : "Android 9 or lower: filesDir execution restrictions are looser, still prefer jniLibs for native binaries.");
        ret.put("components", components);
        call.resolve(ret);
    }

    @PluginMethod
    public void importEngineComponentFromSaf(PluginCall call) {
        String slot = call.getString("slot", "");
        if (slot == null || !SAFE_SLOT.matcher(slot).matches()) {
            call.reject("Invalid component slot.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "application/java-archive",
                "application/zip",
                "application/octet-stream"
        });
        call.getData().put("slot", slot);
        startActivityForResult(call, intent, "handleComponentImportResult");
    }

    @ActivityCallback
    private void handleComponentImportResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Component import cancelled.");
            return;
        }
        Uri uri = result.getData().getData();
        String slot = call.getString("slot", "");
        if (uri == null || !SAFE_SLOT.matcher(slot).matches()) {
            call.reject("Invalid component URI or slot.");
            return;
        }
        Context ctx = getContext();
        File slotDir = new File(engineRoot(ctx), slot);
        if (!slotDir.exists()) slotDir.mkdirs();

        String safeName = slot + "-component.bin";
        String seg = uri.getLastPathSegment();
        if (seg != null) {
            String base = seg.replaceAll("[^A-Za-z0-9._-]", "_");
            if (base.length() > 3 && base.length() <= 64 && !base.startsWith(".")) {
                safeName = base;
            }
        }
        File target = new File(slotDir, safeName);
        if (!isSafeChild(slotDir, target)) {
            call.reject("Rejected unsafe destination path.");
            return;
        }

        try (InputStream in = ctx.getContentResolver().openInputStream(uri);
             FileOutputStream out = new FileOutputStream(target)) {
            if (in == null) {
                call.reject("Could not open selected file.");
                return;
            }
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            if (safeName.toLowerCase(Locale.US).endsWith(".jar")) {
                target.setReadOnly();
            }
            String sha = computeSha256(target);
            appendBuildLog(ctx, "Imported component '" + safeName + "' into slot '" + slot + "' (" + target.length() + " bytes, SHA-256: " + sha + ").");

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("slot", slot);
            ret.put("fileName", safeName);
            ret.put("sizeBytes", target.length());
            ret.put("sha256", sha);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to import component: " + e.getMessage());
        }
    }

    @PluginMethod
    public void saveProjectFilesToDevice(PluginCall call) {
        String slug = call.getString("slug", "").trim().toLowerCase(Locale.US);
        JSArray files = call.getArray("files");
        if (!SAFE_SLUG.matcher(slug).matches() || files == null || files.length() == 0) {
            call.reject("Invalid project slug or empty files list.");
            return;
        }

        Context ctx = getContext();
        File projectDir = new File(projectsRoot(ctx), slug);
        if (!isSafeChild(projectsRoot(ctx), projectDir)) {
            call.reject("Invalid project path.");
            return;
        }
        if (!projectDir.exists()) projectDir.mkdirs();

        int written = 0;
        try {
            for (int i = 0; i < files.length(); i++) {
                JSObject item = JSObject.fromJSONObject(files.getJSONObject(i));
                String rel = item.getString("path", "");
                String content = item.getString("content", "");
                if (rel.isEmpty() || rel.startsWith("/") || rel.contains("..") || rel.contains("\\")) {
                    continue;
                }
                File dest = new File(projectDir, rel);
                if (!isSafeChild(projectDir, dest)) continue;
                File parent = dest.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (FileOutputStream fos = new FileOutputStream(dest)) {
                    fos.write(content.getBytes(StandardCharsets.UTF_8));
                }
                written++;
            }
            appendBuildLog(ctx, "Saved " + written + " project file(s) locally for '" + slug + "' inside app-private storage.");
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("projectDir", projectDir.getAbsolutePath());
            ret.put("written", written);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed saving project files: " + e.getMessage());
        }
    }

    @PluginMethod
    public void runLocalBuildCheck(PluginCall call) {
        String slug = call.getString("slug", "").trim().toLowerCase(Locale.US);
        Context ctx = getContext();
        File root = engineRoot(ctx);

        // Clear previous log before running a fresh check
        File logFile = latestLogFile(ctx);
        if (logFile.exists()) logFile.delete();

        appendBuildLog(ctx, "Starting in-app Android build pre-flight (no Termux / no PC) for project: " + (slug.isEmpty() ? "unnamed" : slug));

        boolean hasSdk = dirFileCount(new File(root, "sdk")) > 0;
        boolean hasCompilers = dirFileCount(new File(root, "compilers")) > 0;
        boolean hasJdk = dirFileCount(new File(root, "jdk")) > 0;
        boolean hasSigner = dirFileCount(new File(root, "signer")) > 0;
        boolean hasCache = dirFileCount(new File(root, "gradle-cache")) > 0;
        boolean hasNativeAapt2 = hasNativeBinary(ctx, "libaapt2.so");

        appendBuildLog(ctx, "Check android.jar SDK platform: " + (hasSdk ? "PRESENT" : "MISSING"));
        appendBuildLog(ctx, "Check ECJ/Kotlin compiler JAR: " + (hasCompilers ? "PRESENT" : "MISSING"));
        appendBuildLog(ctx, "Check D8/R8 DEX compiler JAR: " + (hasJdk ? "PRESENT" : "MISSING"));
        appendBuildLog(ctx, "Check apksig signer: " + (hasSigner ? "PRESENT" : "MISSING"));
        appendBuildLog(ctx, "Check offline Maven cache: " + (hasCache ? "PRESENT" : "MISSING"));
        appendBuildLog(ctx, "Check bundled native libaapt2.so (jniLibs): " + (hasNativeAapt2 ? "PRESENT" : "MISSING"));

        String status;
        String summary;
        if (!hasNativeAapt2) {
            status = "REQUIRES_NATIVE_LIBS_OR_CLOUD";
            summary = "Bundled ARM64 libaapt2.so is not present in this APK build yet. Import missing components or use GitHub Actions cloud build until native jniLibs are packaged and physically tested.";
        } else if (!hasSdk || !hasCompilers || !hasJdk || !hasSigner) {
            status = "MISSING_COMPONENTS";
            summary = "One or more in-app compiler/SDK components are missing from filesDir/build-engine/.";
        } else {
            status = "PREFLIGHT_COMPLETE_UNTESTED";
            summary = "All required slots are populated. Full offline APK compilation still requires physical Android phone runtime verification before being marked PASSED.";
        }

        appendBuildLog(ctx, "Pre-flight result: " + status + " — " + summary);

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("status", status);
        ret.put("summary", summary);
        ret.put("logPath", logFile.getAbsolutePath());
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadToolchainComponent(PluginCall call) {
        String artifactId = call.getString("artifactId", "").trim().toLowerCase(Locale.US);
        if (!ToolchainDownloader.CATALOG.containsKey(artifactId)) {
            call.reject("Unknown toolchain artifactId: " + artifactId);
            return;
        }
        Context ctx = getContext();
        new Thread(() -> {
            ToolchainDownloader.DownloadResult res = ToolchainDownloader.downloadArtifact(
                    ctx,
                    artifactId,
                    (id, pct, msg) -> {
                        appendBuildLog(ctx, msg);
                        JSObject ev = new JSObject();
                        ev.put("stage", "download-" + id);
                        ev.put("percent", pct);
                        ev.put("message", msg);
                        notifyListeners("buildProgress", ev);
                    }
            );
            JSObject out = new JSObject();
            out.put("ok", res.ok);
            out.put("artifactId", artifactId);
            out.put("filePath", res.filePath);
            out.put("sizeBytes", res.sizeBytes);
            out.put("sha256", res.sha256);
            if (res.error != null) out.put("error", res.error);
            if (res.ok) call.resolve(out);
            else call.reject(res.error != null ? res.error : "Download failed.");
        }, "NiceToolchainDownload-" + artifactId).start();
    }

    @PluginMethod
    public void resolveMavenDependency(PluginCall call) {
        String coordinate = call.getString("coordinate", "").trim();
        if (coordinate.isEmpty()) {
            call.reject("Provide a Maven coordinate (group:artifact:version).");
            return;
        }
        Context ctx = getContext();
        new Thread(() -> {
            ToolchainDownloader.DownloadResult res = ToolchainDownloader.downloadMavenCoordinate(
                    ctx,
                    coordinate,
                    (id, pct, msg) -> {
                        appendBuildLog(ctx, msg);
                        JSObject ev = new JSObject();
                        ev.put("stage", "dep");
                        ev.put("percent", pct);
                        ev.put("message", msg);
                        notifyListeners("buildProgress", ev);
                    }
            );
            if (res.ok) {
                JSObject out = new JSObject();
                out.put("ok", true);
                out.put("coordinate", coordinate);
                out.put("filePath", res.filePath);
                out.put("sizeBytes", res.sizeBytes);
                out.put("sha256", res.sha256);
                call.resolve(out);
            } else {
                call.reject(res.error != null ? res.error : "Dependency download failed.");
            }
        }, "NiceMavenResolve").start();
    }

    @PluginMethod
    public void compileApkOnDevice(PluginCall call) {
        String slug = call.getString("slug", "").trim().toLowerCase(Locale.US);
        boolean minify = call.getBoolean("minify", false);
        if (!SAFE_SLUG.matcher(slug).matches()) {
            call.reject("Invalid project slug.");
            return;
        }
        Context ctx = getContext();
        new Thread(() -> {
            File logFile = latestLogFile(ctx);
            if (logFile.exists()) logFile.delete();
            appendBuildLog(ctx, "=== Real On-Device APK Compilation Started: " + slug + " ===");

            OnDeviceApkCompiler.BuildOutcome outcome = OnDeviceApkCompiler.buildApk(
                    ctx,
                    slug,
                    minify,
                    (stage, pct, line) -> {
                        appendBuildLog(ctx, line);
                        JSObject ev = new JSObject();
                        ev.put("stage", stage);
                        ev.put("percent", pct);
                        ev.put("message", line);
                        notifyListeners("buildProgress", ev);
                    }
            );

            JSObject out = new JSObject();
            out.put("success", outcome.success && outcome.verified);
            out.put("verified", outcome.verified);
            out.put("stage", outcome.stage);
            out.put("apkPath", outcome.apkPath);
            out.put("sizeBytes", outcome.sizeBytes);
            out.put("sha256", outcome.sha256);
            out.put("packageName", outcome.packageName);
            out.put("versionName", outcome.versionName);
            if (outcome.error != null) {
                appendBuildLog(ctx, "BUILD FAILED at stage '" + outcome.stage + "': " + outcome.error);
                out.put("error", outcome.error);
            }
            call.resolve(out);
        }, "NiceOnDeviceBuild-" + slug).start();
    }

    @PluginMethod
    public void getBuildLogs(PluginCall call) {
        Context ctx = getContext();
        File logFile = latestLogFile(ctx);
        StringBuilder sb = new StringBuilder();
        if (logFile.exists()) {
            try (BufferedReader br = new BufferedReader(new FileReader(logFile))) {
                String line;
                while ((line = br.readLine()) != null) {
                    sb.append(line).append("\n");
                }
            } catch (Exception e) {
                sb.append("Error reading log file: ").append(e.getMessage()).append("\n");
            }
        } else {
            sb.append("No in-app build logs recorded yet. Run the Setup Wizard pre-flight check first.\n");
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("logs", sb.toString());
        call.resolve(ret);
    }

    @PluginMethod
    public void pickSafFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, intent, "handleSafFolderResult");
    }

    @ActivityCallback
    private void handleSafFolderResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Folder selection cancelled.");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("No folder URI returned.");
            return;
        }
        boolean persisted = false;
        try {
            int takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
            persisted = true;
        } catch (Exception ignored) {
            // Some OEM providers do not persist URI grants
        }
        String displayName = querySafDisplayName(getContext().getContentResolver(), treeUri);
        JSObject ret = new JSObject();
        ret.put("uri", treeUri.toString());
        ret.put("persisted", persisted);
        ret.put("name", displayName);
        call.resolve(ret);
    }

    @PluginMethod
    public void pickSafDocuments(PluginCall call) {
        String mimeType = call.getString("mimeType", "*/*");
        JSArray mimeTypesArr = call.getArray("mimeTypes");
        boolean multiple = Boolean.TRUE.equals(call.getBoolean("multiple", false));
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "*/*");
        if (mimeTypesArr != null && mimeTypesArr.length() > 0) {
            try {
                String[] types = new String[mimeTypesArr.length()];
                for (int i = 0; i < mimeTypesArr.length(); i++) {
                    types[i] = mimeTypesArr.getString(i);
                }
                intent.putExtra(Intent.EXTRA_MIME_TYPES, types);
            } catch (Exception ignored) {
                // Fall back to base mimeType filter
            }
        }
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handleSafDocumentsResult");
    }

    @ActivityCallback
    private void handleSafDocumentsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Document selection cancelled.");
            return;
        }
        Intent data = result.getData();
        ContentResolver cr = getContext().getContentResolver();
        JSArray out = new JSArray();
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) out.put(buildSafUriMeta(cr, uri, true));
            }
        } else if (data.getData() != null) {
            out.put(buildSafUriMeta(cr, data.getData(), true));
        }
        if (out.length() == 0) {
            call.reject("No document URI returned.");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("documents", out);
        call.resolve(ret);
    }

    private String resolveCreateDocumentMime(String suggestedName, String requestedMime) {
        String lower = suggestedName != null ? suggestedName.toLowerCase(Locale.US) : "";
        // Using text/plain on Android causes DocumentsProvider to append ".txt" to source files like MainActivity.kt.
        if (requestedMime != null && !requestedMime.isEmpty() && !"text/plain".equalsIgnoreCase(requestedMime)) {
            return requestedMime;
        }
        if (lower.endsWith(".txt") || lower.endsWith(".log") || lower.endsWith(".md")) return "text/plain";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".xml")) return "application/xml";
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".csv")) return "text/csv";
        if (lower.endsWith(".zip")) return "application/zip";
        if (lower.endsWith(".kt") || lower.endsWith(".kts") || lower.endsWith(".java")
                || lower.endsWith(".js") || lower.endsWith(".ts") || lower.endsWith(".tsx")
                || lower.endsWith(".jsx") || lower.endsWith(".py") || lower.endsWith(".gradle")
                || lower.endsWith(".yaml") || lower.endsWith(".yml") || lower.endsWith(".css")
                || lower.endsWith(".c") || lower.endsWith(".cpp") || lower.endsWith(".h")
                || lower.endsWith(".sql") || lower.endsWith(".sh") || lower.endsWith(".toml")
                || lower.endsWith(".properties")) {
            return "application/octet-stream";
        }
        return requestedMime != null && !requestedMime.isEmpty() ? requestedMime : "application/octet-stream";
    }

    @PluginMethod
    public void createSafDocument(PluginCall call) {
        String suggestedName = call.getString("suggestedName", "untitled.txt");
        String mimeType = resolveCreateDocumentMime(suggestedName, call.getString("mimeType", ""));
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, suggestedName);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "handleCreateSafDocResult");
    }

    @ActivityCallback
    private void handleCreateSafDocResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("Document creation cancelled.");
            return;
        }
        Uri uri = result.getData().getData();
        JSObject ret = buildSafUriMeta(getContext().getContentResolver(), uri, true);
        ret.put("ok", true);
        call.resolve(ret);
    }

    private JSObject buildSafUriMeta(ContentResolver cr, Uri uri, boolean tryPersist) {
        boolean persisted = false;
        if (tryPersist) {
            try {
                cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                persisted = true;
            } catch (Exception ignored) {
                try {
                    cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    persisted = true;
                } catch (Exception ignored2) {
                    persisted = false;
                }
            }
        }
        String name = querySafDisplayName(cr, uri);
        long size = querySafDocumentSize(cr, uri);
        JSObject item = new JSObject();
        item.put("uri", uri.toString());
        item.put("name", name);
        item.put("sizeBytes", size);
        item.put("persisted", persisted);
        return item;
    }

    private String querySafDisplayName(ContentResolver cr, Uri uri) {
        try {
            Uri target = DocumentsContract.isTreeUri(uri)
                    ? DocumentsContract.buildDocumentUriUsingTree(uri, DocumentsContract.getTreeDocumentId(uri))
                    : uri;
            try (Cursor c = cr.query(target, new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
            }
        } catch (Exception ignored) {
        }
        return uri.getLastPathSegment() != null ? uri.getLastPathSegment() : "SAF Storage";
    }

    private long querySafDocumentSize(ContentResolver cr, Uri uri) {
        try {
            try (Cursor c = cr.query(uri, new String[]{DocumentsContract.Document.COLUMN_SIZE}, null, null, null)) {
                if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
            }
        } catch (Exception ignored) {
        }
        return -1L;
    }

    private boolean isTreeUriAccessible(ContentResolver cr, Uri treeUri) {
        try {
            String rootId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri rootDoc = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootId);
            try (Cursor c = cr.query(rootDoc, new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID}, null, null, null)) {
                return c != null && c.moveToFirst();
            }
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void getPersistedSafFolders(PluginCall call) {
        ContentResolver cr = getContext().getContentResolver();
        List<UriPermission> perms = cr.getPersistedUriPermissions();
        JSArray folders = new JSArray();
        for (UriPermission perm : perms) {
            Uri uri = perm.getUri();
            if (uri == null || !DocumentsContract.isTreeUri(uri)) continue;
            boolean accessible = isTreeUriAccessible(cr, uri);
            JSObject item = new JSObject();
            item.put("uri", uri.toString());
            item.put("name", accessible ? querySafDisplayName(cr, uri) : "Unavailable / Revoked Folder");
            item.put("canRead", perm.isReadPermission());
            item.put("canWrite", perm.isWritePermission());
            item.put("accessible", accessible);
            item.put("persistedTime", perm.getPersistedTime());
            folders.put(item);
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("folders", folders);
        call.resolve(ret);
    }

    @PluginMethod
    public void releaseSafFolder(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        if (treeStr == null || !treeStr.startsWith("content://")) {
            call.reject("Invalid SAF tree URI.");
            return;
        }
        try {
            Uri uri = Uri.parse(treeStr);
            getContext().getContentResolver().releasePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed releasing SAF folder permission: " + e.getMessage());
        }
    }

    @PluginMethod
    public void checkSafAvailability(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        if (treeStr == null || !treeStr.startsWith("content://")) {
            call.reject("Invalid SAF tree URI.");
            return;
        }
        Uri treeUri = Uri.parse(treeStr);
        ContentResolver cr = getContext().getContentResolver();
        boolean accessible = isTreeUriAccessible(cr, treeUri);
        boolean canWrite = false;
        if (accessible) {
            for (UriPermission p : cr.getPersistedUriPermissions()) {
                if (treeUri.equals(p.getUri())) {
                    canWrite = p.isWritePermission();
                    break;
                }
            }
            if (!canWrite) {
                try {
                    String rootId = DocumentsContract.getTreeDocumentId(treeUri);
                    Uri rootDoc = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootId);
                    try (Cursor c = cr.query(rootDoc, new String[]{DocumentsContract.Document.COLUMN_FLAGS}, null, null, null)) {
                        if (c != null && c.moveToFirst() && !c.isNull(0)) {
                            int flags = c.getInt(0);
                            canWrite = (flags & DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE) != 0;
                        }
                    }
                } catch (Exception ignored) {
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("accessible", accessible);
        ret.put("canWrite", canWrite);
        ret.put("name", accessible ? querySafDisplayName(cr, treeUri) : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String apkPath = call.getString("apkPath", "");
        String contentUriStr = call.getString("contentUri", "");
        Context ctx = getContext();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName()));
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(permIntent);
            call.reject("Grant 'Install unknown apps' permission, then tap Install APK again.");
            return;
        }

        try {
            Uri apkUri;
            if (contentUriStr != null && !contentUriStr.isEmpty()) {
                Uri parsed = Uri.parse(contentUriStr);
                if (!"content".equalsIgnoreCase(parsed.getScheme())) {
                    call.reject("Only content:// URIs are allowed for APK install.");
                    return;
                }
                apkUri = parsed;
            } else if (apkPath != null && !apkPath.isEmpty()) {
                File apkFile = new File(apkPath).getCanonicalFile();
                boolean inAllowedDir = isSafeChild(ctx.getFilesDir(), apkFile) || isSafeChild(ctx.getCacheDir(), apkFile);
                if (!inAllowedDir) {
                    call.reject("Rejected APK path outside app-private storage.");
                    return;
                }
                if (!apkFile.isFile() || !apkFile.getName().toLowerCase(Locale.US).endsWith(".apk")) {
                    call.reject("APK file not found or invalid extension: " + apkFile.getName());
                    return;
                }
                apkUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apkFile);
            } else {
                call.reject("Provide a valid contentUri or apkPath.");
                return;
            }

            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            ctx.startActivity(installIntent);

            JSObject ret = new JSObject();
            ret.put("launched", true);
            ret.put("uri", apkUri.toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to launch APK installer: " + e.getMessage());
        }
    }

    // --- Programming Workspace: Android SAF File Management (Internal Storage & SD Card) ---
    private static final Set<String> WORKSPACE_IGNORED = new HashSet<>(Arrays.asList(
            "node_modules", ".git", "__pycache__", ".venv", "venv", "dist", "build", ".gradle", ".idea"
    ));

    private static boolean isSafeRelativeWorkspacePath(String rel) {
        if (rel == null || rel.isEmpty()) return false;
        if (rel.startsWith("/") || rel.contains("\\") || rel.matches("^[A-Za-z]:.*")) return false;
        for (String seg : rel.split("/")) {
            if (seg.isEmpty() || ".".equals(seg) || "..".equals(seg)) return false;
        }
        return true;
    }

    private void walkSafTree(
            ContentResolver cr,
            Uri treeUri,
            String docId,
            String prefix,
            int depth,
            JSArray out
    ) {
        if (depth > 8 || out.length() >= 1000) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
        String[] proj = {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE
        };
        try (Cursor c = cr.query(childrenUri, proj, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext() && out.length() < 1000) {
                String childId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                long size = c.isNull(3) ? -1L : c.getLong(3);
                if (name == null || WORKSPACE_IGNORED.contains(name)) continue;
                String rel = prefix.isEmpty() ? name : prefix + "/" + name;
                boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                if (isDir) {
                    walkSafTree(cr, treeUri, childId, rel, depth + 1, out);
                } else {
                    String lower = name.toLowerCase(Locale.US);
                    if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                            || lower.endsWith(".mp3") || lower.endsWith(".mp4") || lower.endsWith(".zip")
                            || lower.endsWith(".apk") || lower.endsWith(".gguf") || lower.endsWith(".pdf")
                            || lower.endsWith(".so") || lower.endsWith(".jar") || lower.endsWith(".pt")) {
                        continue;
                    }
                    JSObject item = new JSObject();
                    item.put("path", rel);
                    item.put("size", Math.max(0L, size));
                    item.put("largeFile", size > 2L * 1024L * 1024L);
                    out.put(item);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private String findSafDocumentId(ContentResolver cr, Uri treeUri, String rootDocId, String[] parts, int idx) {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, rootDocId);
        String[] proj = {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE
        };
        try (Cursor c = cr.query(childrenUri, proj, null, null, null)) {
            if (c == null) return null;
            while (c.moveToNext()) {
                String id = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                if (!parts[idx].equals(name)) continue;
                if (idx == parts.length - 1) return id;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    return findSafDocumentId(cr, treeUri, id, parts, idx + 1);
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private Uri ensureSafFileUri(ContentResolver cr, Uri treeUri, String relPath) throws Exception {
        String[] parts = relPath.split("/");
        String currentId = DocumentsContract.getTreeDocumentId(treeUri);
        for (int i = 0; i < parts.length; i++) {
            String segment = parts[i];
            boolean isLeaf = (i == parts.length - 1);
            String found = findSafDocumentId(cr, treeUri, currentId, new String[]{segment}, 0);
            if (found != null) {
                currentId = found;
            } else {
                Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, currentId);
                String mime = isLeaf ? "text/plain" : DocumentsContract.Document.MIME_TYPE_DIR;
                Uri created = DocumentsContract.createDocument(cr, parentUri, mime, segment);
                if (created == null) {
                    throw new IllegalStateException("SAF could not create: " + segment);
                }
                currentId = DocumentsContract.getDocumentId(created);
            }
        }
        return DocumentsContract.buildDocumentUriUsingTree(treeUri, currentId);
    }

    @PluginMethod
    public void listWorkspaceFiles(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        if (treeStr == null || !treeStr.startsWith("content://")) {
            call.reject("Invalid SAF tree URI.");
            return;
        }
        Uri treeUri = Uri.parse(treeStr);
        new Thread(() -> {
            try {
                JSArray files = new JSArray();
                String rootId = DocumentsContract.getTreeDocumentId(treeUri);
                walkSafTree(getContext().getContentResolver(), treeUri, rootId, "", 0, files);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("files", files);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed listing SAF folder: " + e.getMessage());
            }
        }, "NiceSafList").start();
    }

    @PluginMethod
    public void readWorkspaceFile(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        int maxBytes = Math.max(64 * 1024, Math.min(32 * 1024 * 1024, call.getInt("maxBytes", 8 * 1024 * 1024)));
        if (treeStr == null || !treeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(relPath)) {
            call.reject("Invalid SAF URI or relative path.");
            return;
        }
        Uri treeUri = Uri.parse(treeStr);
        ContentResolver cr = getContext().getContentResolver();
        new Thread(() -> {
            try {
                String rootId = DocumentsContract.getTreeDocumentId(treeUri);
                String docId = findSafDocumentId(cr, treeUri, rootId, relPath.split("/"), 0);
                if (docId == null) {
                    call.reject("File not found in selected folder: " + relPath);
                    return;
                }
                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                long declaredSize = querySafDocumentSize(cr, docUri);
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                boolean truncated = false;
                try (InputStream in = cr.openInputStream(docUri)) {
                    if (in == null) {
                        call.reject("Unable to open file stream (permission revoked or storage disconnected).");
                        return;
                    }
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    int total = 0;
                    while ((n = in.read(buf)) > 0) {
                        if (total + n > maxBytes) {
                            int remaining = maxBytes - total;
                            if (remaining > 0) bos.write(buf, 0, remaining);
                            truncated = true;
                            break;
                        }
                        bos.write(buf, 0, n);
                        total += n;
                    }
                }
                byte[] bytes = bos.toByteArray();
                boolean hasBom = bytes.length >= 3
                        && (bytes[0] & 0xFF) == 0xEF
                        && (bytes[1] & 0xFF) == 0xBB
                        && (bytes[2] & 0xFF) == 0xBF;
                int startOffset = hasBom ? 3 : 0;
                String text = new String(bytes, startOffset, bytes.length - startOffset, StandardCharsets.UTF_8);
                String eol = text.contains("\r\n") ? "CRLF" : "LF";
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("path", relPath);
                ret.put("content", text);
                ret.put("sizeBytes", declaredSize >= 0 ? declaredSize : bytes.length);
                ret.put("readBytes", bytes.length);
                ret.put("truncated", truncated);
                ret.put("hasBom", hasBom);
                ret.put("eol", eol);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed reading SAF file: " + e.getMessage());
            }
        }, "NiceSafRead").start();
    }

    @PluginMethod
    public void writeWorkspaceFile(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        String content = call.getString("content", "");
        boolean includeBom = Boolean.TRUE.equals(call.getBoolean("hasBom", false));
        if (treeStr == null || !treeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(relPath)) {
            call.reject("Invalid SAF URI or relative path.");
            return;
        }
        Uri treeUri = Uri.parse(treeStr);
        ContentResolver cr = getContext().getContentResolver();
        new Thread(() -> {
            try {
                Uri docUri = ensureSafFileUri(cr, treeUri, relPath);
                byte[] payload = (content != null ? content : "").getBytes(StandardCharsets.UTF_8);
                long expectedBytes = payload.length + (includeBom ? 3L : 0L);
                try (OutputStream out = cr.openOutputStream(docUri, "wt")) {
                    if (out == null) {
                        call.reject("Unable to open output stream for writing (storage read-only or permission revoked).");
                        return;
                    }
                    if (includeBom) {
                        out.write(new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF});
                    }
                    int offset = 0;
                    int chunkSize = 64 * 1024;
                    while (offset < payload.length) {
                        int len = Math.min(chunkSize, payload.length - offset);
                        out.write(payload, offset, len);
                        offset += len;
                    }
                    out.flush();
                }
                java.security.MessageDigest expectedDigest = java.security.MessageDigest.getInstance("SHA-256");
                if (includeBom) {
                    expectedDigest.update(new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF});
                }
                expectedDigest.update(payload);
                String expectedSha = bytesToHex(expectedDigest.digest());

                long verifiedBytes = 0L;
                java.security.MessageDigest readDigest = java.security.MessageDigest.getInstance("SHA-256");
                try (InputStream verifyIn = cr.openInputStream(docUri)) {
                    if (verifyIn == null) {
                        call.reject("Write verification failed: could not reopen saved file from SAF storage.");
                        return;
                    }
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = verifyIn.read(buf)) > 0) {
                        verifiedBytes += n;
                        readDigest.update(buf, 0, n);
                    }
                }
                String verifiedSha = bytesToHex(readDigest.digest());
                if (verifiedBytes != expectedBytes || !expectedSha.equals(verifiedSha)) {
                    call.reject("Write verification failed: expected " + expectedBytes + " bytes (sha=" + expectedSha.substring(0, 8) + ") but read back " + verifiedBytes + " bytes (sha=" + verifiedSha.substring(0, 8) + ").");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("path", relPath);
                ret.put("writtenBytes", verifiedBytes);
                ret.put("sha256", verifiedSha);
                ret.put("verified", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed writing SAF file: " + e.getMessage());
            }
        }, "NiceSafWrite").start();
    }

    @PluginMethod
    public void readSafFileChunk(PluginCall call) {
        String uriStr = call.getString("uri", "");
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        long offset = Math.max(0L, call.getLong("offset", 0L));
        int length = Math.max(1024, Math.min(1024 * 1024, call.getInt("length", 64 * 1024)));
        ContentResolver cr = getContext().getContentResolver();
        new Thread(() -> {
            try {
                Uri docUri;
                if (uriStr != null && uriStr.startsWith("content://")) {
                    docUri = Uri.parse(uriStr);
                } else if (treeStr != null && treeStr.startsWith("content://") && isSafeRelativeWorkspacePath(relPath)) {
                    Uri treeUri = Uri.parse(treeStr);
                    String docId = findSafDocumentId(cr, treeUri, DocumentsContract.getTreeDocumentId(treeUri), relPath.split("/"), 0);
                    if (docId == null) {
                        call.reject("File not found: " + relPath);
                        return;
                    }
                    docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                } else {
                    call.reject("Provide a valid content:// uri or treeUri + relativePath.");
                    return;
                }
                byte[] buffer = new byte[length];
                int totalRead = 0;
                try (InputStream in = cr.openInputStream(docUri)) {
                    if (in == null) {
                        call.reject("Unable to open stream for chunked read.");
                        return;
                    }
                    long skipped = 0L;
                    while (skipped < offset) {
                        long s = in.skip(offset - skipped);
                        if (s <= 0) {
                            if (in.read() == -1) break;
                            skipped++;
                        } else {
                            skipped += s;
                        }
                    }
                    while (totalRead < length) {
                        int n = in.read(buffer, totalRead, length - totalRead);
                        if (n <= 0) break;
                        totalRead += n;
                    }
                }
                long fileSize = querySafDocumentSize(cr, docUri);
                byte[] exact = Arrays.copyOf(buffer, totalRead);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("offset", offset);
                ret.put("bytesRead", totalRead);
                ret.put("fileSize", fileSize);
                ret.put("eof", totalRead < length);
                ret.put("base64", Base64.encodeToString(exact, Base64.NO_WRAP));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Chunked read failed: " + e.getMessage());
            }
        }, "NiceSafChunkRead").start();
    }

    @PluginMethod
    public void writeSafFileChunk(PluginCall call) {
        String uriStr = call.getString("uri", "");
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        String base64 = call.getString("base64", "");
        boolean append = Boolean.TRUE.equals(call.getBoolean("append", false));
        ContentResolver cr = getContext().getContentResolver();
        new Thread(() -> {
            try {
                Uri docUri;
                if (uriStr != null && uriStr.startsWith("content://")) {
                    docUri = Uri.parse(uriStr);
                } else if (treeStr != null && treeStr.startsWith("content://") && isSafeRelativeWorkspacePath(relPath)) {
                    docUri = ensureSafFileUri(cr, Uri.parse(treeStr), relPath);
                } else {
                    call.reject("Provide a valid content:// uri or treeUri + relativePath.");
                    return;
                }
                byte[] chunk = Base64.decode(base64 != null ? base64 : "", Base64.DEFAULT);
                String mode = append ? "wa" : "wt";
                try (OutputStream out = cr.openOutputStream(docUri, mode)) {
                    if (out == null) {
                        call.reject("Unable to open output stream for chunked write.");
                        return;
                    }
                    out.write(chunk);
                    out.flush();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("bytesWritten", chunk.length);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Chunked write failed: " + e.getMessage());
            }
        }, "NiceSafChunkWrite").start();
    }

    @PluginMethod
    public void readSafDocumentUri(PluginCall call) {
        String uriStr = call.getString("uri", "");
        int maxBytes = Math.max(64 * 1024, Math.min(32 * 1024 * 1024, call.getInt("maxBytes", 8 * 1024 * 1024)));
        if (uriStr == null || !uriStr.startsWith("content://")) {
            call.reject("Invalid content:// document URI.");
            return;
        }
        Uri docUri = Uri.parse(uriStr);
        ContentResolver cr = getContext().getContentResolver();
        new Thread(() -> {
            try {
                String displayName = querySafDisplayName(cr, docUri);
                long declaredSize = querySafDocumentSize(cr, docUri);
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                boolean truncated = false;
                try (InputStream in = cr.openInputStream(docUri)) {
                    if (in == null) {
                        call.reject("Unable to open selected document stream (permission denied or file removed).");
                        return;
                    }
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    int total = 0;
                    while ((n = in.read(buf)) > 0) {
                        if (total + n > maxBytes) {
                            int remaining = maxBytes - total;
                            if (remaining > 0) bos.write(buf, 0, remaining);
                            truncated = true;
                            break;
                        }
                        bos.write(buf, 0, n);
                        total += n;
                    }
                }
                byte[] bytes = bos.toByteArray();
                boolean hasBom = bytes.length >= 3
                        && (bytes[0] & 0xFF) == 0xEF
                        && (bytes[1] & 0xFF) == 0xBB
                        && (bytes[2] & 0xFF) == 0xBF;
                int startOffset = hasBom ? 3 : 0;
                String text = new String(bytes, startOffset, bytes.length - startOffset, StandardCharsets.UTF_8);
                String eol = text.contains("\r\n") ? "CRLF" : "LF";
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("uri", uriStr);
                ret.put("name", displayName);
                ret.put("content", text);
                ret.put("sizeBytes", declaredSize >= 0 ? declaredSize : bytes.length);
                ret.put("readBytes", bytes.length);
                ret.put("truncated", truncated);
                ret.put("hasBom", hasBom);
                ret.put("eol", eol);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed reading SAF document: " + e.getMessage());
            }
        }, "NiceSafDocRead").start();
    }

    @PluginMethod
    public void writeSafDocumentUri(PluginCall call) {
        String uriStr = call.getString("uri", "");
        String content = call.getString("content", "");
        boolean includeBom = Boolean.TRUE.equals(call.getBoolean("hasBom", false));
        if (uriStr == null || !uriStr.startsWith("content://")) {
            call.reject("Invalid content:// document URI.");
            return;
        }
        Uri docUri = Uri.parse(uriStr);
        ContentResolver cr = getContext().getContentResolver();
        new Thread(() -> {
            try {
                byte[] payload = (content != null ? content : "").getBytes(StandardCharsets.UTF_8);
                long expectedBytes = payload.length + (includeBom ? 3L : 0L);
                OutputStream out = null;
                try {
                    out = cr.openOutputStream(docUri, "wt");
                } catch (Exception ignored) {
                    out = cr.openOutputStream(docUri, "w");
                }
                if (out == null) {
                    call.reject("Unable to open document for writing (read-only provider or permission revoked).");
                    return;
                }
                try (OutputStream writer = out) {
                    if (includeBom) {
                        writer.write(new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF});
                    }
                    int offset = 0;
                    int chunkSize = 64 * 1024;
                    while (offset < payload.length) {
                        int len = Math.min(chunkSize, payload.length - offset);
                        writer.write(payload, offset, len);
                        offset += len;
                    }
                    writer.flush();
                }
                MessageDigest expectedDigest = MessageDigest.getInstance("SHA-256");
                if (includeBom) {
                    expectedDigest.update(new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF});
                }
                expectedDigest.update(payload);
                String expectedSha = bytesToHex(expectedDigest.digest());

                long verifiedBytes = 0L;
                MessageDigest readDigest = MessageDigest.getInstance("SHA-256");
                try (InputStream verifyIn = cr.openInputStream(docUri)) {
                    if (verifyIn == null) {
                        call.reject("Save verification failed: could not reopen document from storage provider.");
                        return;
                    }
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = verifyIn.read(buf)) > 0) {
                        verifiedBytes += n;
                        readDigest.update(buf, 0, n);
                    }
                }
                String verifiedSha = bytesToHex(readDigest.digest());
                if (verifiedBytes != expectedBytes || !expectedSha.equals(verifiedSha)) {
                    call.reject("Save verification failed: byte count or SHA-256 mismatch on read-back.");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("uri", uriStr);
                ret.put("writtenBytes", verifiedBytes);
                ret.put("sha256", verifiedSha);
                ret.put("verified", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed writing SAF document: " + e.getMessage());
            }
        }, "NiceSafDocWrite").start();
    }

    @PluginMethod
    public void createSafEntry(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        boolean isDirectory = Boolean.TRUE.equals(call.getBoolean("isDirectory", false));
        if (treeStr == null || !treeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(relPath)) {
            call.reject("Invalid SAF URI or relative path.");
            return;
        }
        ContentResolver cr = getContext().getContentResolver();
        try {
            Uri treeUri = Uri.parse(treeStr);
            String[] parts = relPath.split("/");
            String currentId = DocumentsContract.getTreeDocumentId(treeUri);
            for (int i = 0; i < parts.length; i++) {
                String seg = parts[i];
                boolean leaf = (i == parts.length - 1);
                String found = findSafDocumentId(cr, treeUri, currentId, new String[]{seg}, 0);
                if (found != null) {
                    currentId = found;
                } else {
                    Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, currentId);
                    String mime = (leaf && !isDirectory) ? "text/plain" : DocumentsContract.Document.MIME_TYPE_DIR;
                    Uri created = DocumentsContract.createDocument(cr, parentUri, mime, seg);
                    if (created == null) {
                        call.reject("Could not create: " + seg);
                        return;
                    }
                    currentId = DocumentsContract.getDocumentId(created);
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", relPath);
            ret.put("uri", DocumentsContract.buildDocumentUriUsingTree(treeUri, currentId).toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed creating SAF entry: " + e.getMessage());
        }
    }

    @PluginMethod
    public void renameSafEntry(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        String newName = call.getString("newName", "").trim();
        if (treeStr == null || !treeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(relPath)
                || newName.isEmpty() || newName.contains("/") || newName.contains("\\") || "..".equals(newName)) {
            call.reject("Invalid SAF URI, path, or target name.");
            return;
        }
        ContentResolver cr = getContext().getContentResolver();
        try {
            Uri treeUri = Uri.parse(treeStr);
            String docId = findSafDocumentId(cr, treeUri, DocumentsContract.getTreeDocumentId(treeUri), relPath.split("/"), 0);
            if (docId == null) {
                call.reject("Entry not found: " + relPath);
                return;
            }
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            Uri renamed = DocumentsContract.renameDocument(cr, docUri, newName);
            if (renamed == null) {
                call.reject("Storage provider rejected rename operation.");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("uri", renamed.toString());
            ret.put("name", newName);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Rename failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void deleteSafEntry(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        if (treeStr == null || !treeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(relPath)) {
            call.reject("Invalid SAF URI or relative path.");
            return;
        }
        ContentResolver cr = getContext().getContentResolver();
        try {
            Uri treeUri = Uri.parse(treeStr);
            String docId = findSafDocumentId(cr, treeUri, DocumentsContract.getTreeDocumentId(treeUri), relPath.split("/"), 0);
            if (docId == null) {
                call.reject("Entry not found: " + relPath);
                return;
            }
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            boolean deleted = DocumentsContract.deleteDocument(cr, docUri);
            if (!deleted) {
                call.reject("Storage provider refused delete operation.");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("deleted", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Delete failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void copySafEntry(PluginCall call) {
        String sourceUriStr = call.getString("sourceUri", "");
        String destTreeStr = call.getString("destTreeUri", "");
        String sourceRel = call.getString("sourceRelativePath", "");
        String destRel = call.getString("destRelativePath", "");
        if (destTreeStr == null || !destTreeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(destRel)) {
            call.reject("Invalid destination tree URI or relative path.");
            return;
        }
        ContentResolver cr = getContext().getContentResolver();
        new Thread(() -> {
            try {
                Uri destTree = Uri.parse(destTreeStr);
                Uri srcUri;
                if (sourceUriStr != null && sourceUriStr.startsWith("content://")) {
                    srcUri = Uri.parse(sourceUriStr);
                } else if (isSafeRelativeWorkspacePath(sourceRel)) {
                    String srcDocId = findSafDocumentId(cr, destTree, DocumentsContract.getTreeDocumentId(destTree), sourceRel.split("/"), 0);
                    if (srcDocId == null) {
                        call.reject("Source file not found: " + sourceRel);
                        return;
                    }
                    srcUri = DocumentsContract.buildDocumentUriUsingTree(destTree, srcDocId);
                } else {
                    call.reject("Provide a valid sourceUri or sourceRelativePath.");
                    return;
                }
                Uri dstUri = ensureSafFileUri(cr, destTree, destRel);
                long copied = 0L;
                try (InputStream in = cr.openInputStream(srcUri);
                     OutputStream out = cr.openOutputStream(dstUri, "wt")) {
                    if (in == null || out == null) {
                        call.reject("Could not open source or destination stream.");
                        return;
                    }
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        copied += n;
                    }
                    out.flush();
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("bytesCopied", copied);
                ret.put("destPath", destRel);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Buffered copy failed: " + e.getMessage());
            }
        }, "NiceSafCopy").start();
    }

    // --- Programming Workspace: Local AI Model Management (Data Science & ML) ---
    @PluginMethod
    public void getLocalAiStatus(PluginCall call) {
        LocalLlmEngine.RuntimeStatus st = LocalLlmEngine.getStatus(getContext());
        JSArray modelsArr = new JSArray();
        for (LocalLlmEngine.InstalledModelInfo m : st.models) {
            JSObject item = new JSObject();
            item.put("id", m.id);
            item.put("displayName", m.displayName);
            item.put("fileName", m.fileName);
            item.put("approxMb", m.approxMb);
            item.put("minRamMb", m.minRamMb);
            item.put("specialization", m.specialization);
            item.put("installed", m.installed);
            item.put("sizeBytes", m.sizeBytes);
            modelsArr.put(item);
        }
        JSObject ret = new JSObject();
        ret.put("nativeRuntimePresent", st.nativeRuntimePresent);
        ret.put("runtimeDetail", st.runtimeDetail);
        ret.put("totalRamMb", st.totalRamMb);
        ret.put("availableRamMb", st.availableRamMb);
        ret.put("freeStorageMb", st.freeStorageMb);
        ret.put("modelsDir", st.modelsDir);
        ret.put("models", modelsArr);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadLocalModel(PluginCall call) {
        String modelId = call.getString("modelId", "").trim();
        if (!LocalLlmEngine.CATALOG.containsKey(modelId)) {
            call.reject("Unknown local model ID: " + modelId);
            return;
        }
        Context ctx = getContext();
        new Thread(() -> {
            LocalLlmEngine.ModelResult res = LocalLlmEngine.downloadModel(
                    ctx,
                    modelId,
                    (id, pct, msg) -> {
                        JSObject ev = new JSObject();
                        ev.put("modelId", id);
                        ev.put("percent", pct);
                        ev.put("message", msg);
                        notifyListeners("localModelProgress", ev);
                    }
            );
            if (res.ok) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("modelId", modelId);
                ret.put("filePath", res.filePath);
                ret.put("sizeBytes", res.sizeBytes);
                ret.put("sha256", res.sha256);
                call.resolve(ret);
            } else {
                call.reject(res.error != null ? res.error : "Model download failed.");
            }
        }, "NiceModelDownload-" + modelId).start();
    }

    @PluginMethod
    public void deleteLocalModel(PluginCall call) {
        String modelId = call.getString("modelId", "").trim();
        boolean ok = LocalLlmEngine.deleteModel(getContext(), modelId);
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void inferLocalModel(PluginCall call) {
        String modelId = call.getString("modelId", "").trim();
        String prompt = call.getString("prompt", "");
        LocalLlmEngine.ModelResult res = LocalLlmEngine.runInference(getContext(), modelId, prompt);
        if (res.ok) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("output", res.sha256);
            call.resolve(ret);
        } else {
            call.reject(res.error != null ? res.error : "Local inference runtime unavailable.");
        }
    }

    // Optional advanced developer integration only (NOT required for Nice App Factory)
    @PluginMethod
    public void openTermux(PluginCall call) {
        if (!isPackageInstalled(TERMUX_PKG)) {
            call.reject("Optional Termux app is not installed.");
            return;
        }
        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(TERMUX_PKG);
        if (launch == null) {
            call.reject("Cannot launch Termux.");
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(launch);
        JSObject ret = new JSObject();
        ret.put("launched", true);
        call.resolve(ret);
    }

    // -------------------------------------------------------------------------
    // Strict Temporary File Auto-Deletion Policy (Android cacheDir only)
    // Never stores attachments in public Downloads, Gallery, or project filesDir.
    // -------------------------------------------------------------------------

    private boolean deleteRecursive(File target) {
        if (target == null || !target.exists()) return true;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        return target.delete() || !target.exists();
    }

    private int countEntriesRecursive(File target) {
        if (target == null || !target.exists()) return 0;
        if (!target.isDirectory()) return 1;
        int total = 0;
        File[] children = target.listFiles();
        if (children != null) {
            for (File child : children) {
                total += child.isDirectory() ? (1 + countEntriesRecursive(child)) : 1;
            }
        }
        return total;
    }

    private String sanitizeTempFileName(String raw) {
        String name = raw == null ? "attachment.bin" : new File(raw).getName();
        name = name.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (name.length() > 80) name = name.substring(name.length() - 80);
        if (name.isEmpty() || ".".equals(name) || "..".equals(name) || !SAFE_TEMP_FILE.matcher(name).matches()) {
            return "attachment-" + System.currentTimeMillis() + ".bin";
        }
        return name;
    }

    private long clampTempTtl(long ttlMs) {
        long min = 60L * 1000L;
        long max = 24L * 60L * 60L * 1000L;
        if (ttlMs <= 0L) return DEFAULT_TEMP_TTL_MS;
        return Math.max(min, Math.min(max, ttlMs));
    }

    private JSONObject readTempMeta(File sessionDir) {
        File metaFile = new File(sessionDir, "session.json");
        if (!metaFile.exists()) return null;
        try (BufferedReader br = new BufferedReader(new FileReader(metaFile))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return new JSONObject(sb.toString());
        } catch (Exception e) {
            return null;
        }
    }

    private void writeTempMeta(File sessionDir, JSONObject meta) throws Exception {
        File metaFile = new File(sessionDir, "session.json");
        try (FileOutputStream fos = new FileOutputStream(metaFile)) {
            fos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
        }
    }

    private int[] sweepExpiredTempSessionsInternal(Context ctx, long defaultTtlMs) {
        int removed = 0;
        int skipped = 0;
        int failed = 0;
        File root = tempSessionsRoot(ctx);
        if (!root.exists()) return new int[]{0, 0, 0};
        File[] dirs = root.listFiles();
        if (dirs == null) return new int[]{0, 0, 0};
        long now = System.currentTimeMillis();
        for (File dir : dirs) {
            if (!dir.isDirectory() || !isSafeChild(root, dir)) continue;
            String sid = dir.getName();
            if (ACTIVE_TEMP_SESSIONS.contains(sid)) {
                skipped++;
                continue;
            }
            JSONObject meta = readTempMeta(dir);
            String state = meta != null ? meta.optString("state", "marked_for_cleanup") : "marked_for_cleanup";
            long lastActivity = meta != null ? meta.optLong("lastActivityAt", dir.lastModified()) : dir.lastModified();
            long ttl = meta != null ? clampTempTtl(meta.optLong("ttlMs", defaultTtlMs)) : clampTempTtl(defaultTtlMs);
            boolean expired = (now - lastActivity) >= ttl;
            boolean marked = "marked_for_cleanup".equals(state) || new File(dir, ".cleanup-pending").exists();
            if (!marked && !expired && "active".equals(state)) {
                skipped++;
                continue;
            }
            boolean cleared = false;
            for (int attempt = 0; attempt < 3; attempt++) {
                deleteRecursive(dir);
                if (!dir.exists()) {
                    cleared = true;
                    break;
                }
            }
            if (cleared) removed++;
            else failed++;
        }
        return new int[]{removed, skipped, failed};
    }

    @PluginMethod
    public void createTempSession(PluginCall call) {
        String sessionId = call.getString("sessionId", "").trim();
        if (!SAFE_TEMP_SESSION.matcher(sessionId).matches()) {
            call.reject("Invalid temporary session ID.");
            return;
        }
        long ttlMs = clampTempTtl(call.getLong("ttlMs", DEFAULT_TEMP_TTL_MS));
        try {
            File root = tempSessionsRoot(getContext());
            File sessionDir = new File(root, sessionId);
            if (!isSafeChild(root, sessionDir)) {
                call.reject("Unsafe temporary session path.");
                return;
            }
            new File(sessionDir, "files").mkdirs();
            new File(sessionDir, "thumbs").mkdirs();
            long now = System.currentTimeMillis();
            JSONObject meta = new JSONObject();
            meta.put("sessionId", sessionId);
            meta.put("state", "active");
            meta.put("createdAt", now);
            meta.put("lastActivityAt", now);
            meta.put("ttlMs", ttlMs);
            writeTempMeta(sessionDir, meta);
            ACTIVE_TEMP_SESSIONS.add(sessionId);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("sessionId", sessionId);
            ret.put("ttlMs", ttlMs);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed creating temporary session: " + e.getMessage());
        }
    }

    @PluginMethod
    public void saveTempAttachment(PluginCall call) {
        String sessionId = call.getString("sessionId", "").trim();
        String fileName = sanitizeTempFileName(call.getString("fileName", "attachment.bin"));
        String base64 = call.getString("base64", "");
        boolean isThumb = Boolean.TRUE.equals(call.getBoolean("isThumbnail", false));
        if (!SAFE_TEMP_SESSION.matcher(sessionId).matches()) {
            call.reject("Invalid temporary session ID.");
            return;
        }
        if (base64 == null || base64.isEmpty()) {
            call.reject("Empty temporary attachment payload.");
            return;
        }
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (bytes.length == 0 || bytes.length > MAX_TEMP_FILE_BYTES) {
                call.reject("Temporary attachment exceeds 4 MB limit.");
                return;
            }
            File root = tempSessionsRoot(getContext());
            File sessionDir = new File(root, sessionId);
            if (!isSafeChild(root, sessionDir)) {
                call.reject("Unsafe temporary session path.");
                return;
            }
            File targetDir = new File(sessionDir, isThumb ? "thumbs" : "files");
            if (!targetDir.exists()) targetDir.mkdirs();
            File dest = new File(targetDir, System.currentTimeMillis() + "-" + fileName);
            if (!isSafeChild(targetDir, dest)) {
                call.reject("Unsafe attachment filename.");
                return;
            }
            try (FileOutputStream fos = new FileOutputStream(dest)) {
                fos.write(bytes);
                fos.flush();
            }
            JSONObject meta = readTempMeta(sessionDir);
            if (meta == null) {
                meta = new JSONObject();
                meta.put("sessionId", sessionId);
                meta.put("createdAt", System.currentTimeMillis());
                meta.put("ttlMs", DEFAULT_TEMP_TTL_MS);
            }
            meta.put("state", "active");
            meta.put("lastActivityAt", System.currentTimeMillis());
            writeTempMeta(sessionDir, meta);
            ACTIVE_TEMP_SESSIONS.add(sessionId);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("fileName", dest.getName());
            ret.put("sizeBytes", bytes.length);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed saving temporary attachment: " + e.getMessage());
        }
    }

    @PluginMethod
    public void listTempAttachments(PluginCall call) {
        String sessionId = call.getString("sessionId", "").trim();
        if (!SAFE_TEMP_SESSION.matcher(sessionId).matches()) {
            call.reject("Invalid temporary session ID.");
            return;
        }
        File root = tempSessionsRoot(getContext());
        File sessionDir = new File(root, sessionId);
        if (!isSafeChild(root, sessionDir) || !sessionDir.exists()) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("exists", false);
            ret.put("fileCount", 0);
            call.resolve(ret);
            return;
        }
        int remaining = countEntriesRecursive(sessionDir);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("exists", true);
        ret.put("fileCount", remaining);
        call.resolve(ret);
    }

    @PluginMethod
    public void markTempSessionForCleanup(PluginCall call) {
        String sessionId = call.getString("sessionId", "").trim();
        if (!SAFE_TEMP_SESSION.matcher(sessionId).matches()) {
            call.reject("Invalid temporary session ID.");
            return;
        }
        ACTIVE_TEMP_SESSIONS.remove(sessionId);
        File root = tempSessionsRoot(getContext());
        File sessionDir = new File(root, sessionId);
        if (isSafeChild(root, sessionDir) && sessionDir.exists()) {
            try {
                JSONObject meta = readTempMeta(sessionDir);
                if (meta != null) {
                    meta.put("state", "marked_for_cleanup");
                    meta.put("lastActivityAt", System.currentTimeMillis());
                    writeTempMeta(sessionDir, meta);
                } else {
                    new File(sessionDir, ".cleanup-pending").createNewFile();
                }
            } catch (Exception ignored) {
                // Next launch TTL sweep will still catch abandoned sessions
            }
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearTempSession(PluginCall call) {
        String sessionId = call.getString("sessionId", "").trim();
        if (!SAFE_TEMP_SESSION.matcher(sessionId).matches()) {
            call.reject("Invalid temporary session ID.");
            return;
        }
        ACTIVE_TEMP_SESSIONS.remove(sessionId);
        File root = tempSessionsRoot(getContext());
        File sessionDir = new File(root, sessionId);
        if (!isSafeChild(root, sessionDir)) {
            call.reject("Unsafe temporary session path.");
            return;
        }
        boolean cleared = false;
        int attempts = 0;
        String lastError = null;
        for (int i = 1; i <= 3; i++) {
            attempts = i;
            try {
                deleteRecursive(sessionDir);
                if (!sessionDir.exists()) {
                    cleared = true;
                    break;
                }
                lastError = "Files remained after cleanup attempt " + i + ".";
            } catch (Exception e) {
                lastError = e.getMessage();
            }
        }
        int remaining = sessionDir.exists() ? Math.max(1, countEntriesRecursive(sessionDir)) : 0;
        boolean verified = cleared && remaining == 0 && !sessionDir.exists();
        JSObject ret = new JSObject();
        ret.put("cleared", verified);
        ret.put("verified", verified);
        ret.put("remainingCount", remaining);
        ret.put("attempts", attempts);
        ret.put("message", verified ? TEMP_CLEAR_MSG : "Failed to clear all temporary attachments.");
        if (!verified && lastError != null) {
            ret.put("error", lastError);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void sweepExpiredTempSessions(PluginCall call) {
        long ttlMs = clampTempTtl(call.getLong("defaultTtlMs", DEFAULT_TEMP_TTL_MS));
        int[] stats = sweepExpiredTempSessionsInternal(getContext(), ttlMs);
        JSObject ret = new JSObject();
        ret.put("ok", stats[2] == 0);
        ret.put("removedSessions", stats[0]);
        ret.put("skippedActive", stats[1]);
        ret.put("failedSessions", stats[2]);
        call.resolve(ret);
    }
}
