package com.niceappfactory.studio.plugins;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.Settings;
import android.provider.DocumentsContract;
import android.database.Cursor;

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
import java.util.Arrays;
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
        byte[] digest = md.digest();
        StringBuilder sb = new StringBuilder();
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
        try {
            int takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (Exception ignored) {
            // Some OEM providers do not persist URI grants
        }
        JSObject ret = new JSObject();
        ret.put("uri", treeUri.toString());
        call.resolve(ret);
    }


    private Uri findOrCreateSafChild(Uri treeUri, Uri parentUri, String displayName, String mimeType) throws Exception {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri,
                DocumentsContract.getDocumentId(parentUri));
        try (Cursor cursor = getContext().getContentResolver().query(
                childrenUri,
                new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        DocumentsContract.Document.COLUMN_MIME_TYPE},
                null, null, null)) {
            if (cursor != null) {
                while (cursor.moveToNext()) {
                    String name = cursor.getString(1);
                    String existingMime = cursor.getString(2);
                    if (displayName.equals(name) && mimeType.equals(existingMime)) {
                        return DocumentsContract.buildDocumentUriUsingTree(treeUri, cursor.getString(0));
                    }
                }
            }
        }
        Uri created = DocumentsContract.createDocument(
                getContext().getContentResolver(), parentUri, mimeType, displayName);
        if (created == null) throw new Exception("Could not create " + displayName);
        return created;
    }


    private static final int MAX_WORKSPACE_FILES = 200;
    private static final int MAX_WORKSPACE_FILE_BYTES = 1024 * 1024;
    private static final long MAX_WORKSPACE_TOTAL_BYTES = 8L * 1024L * 1024L;
    private static final String[] WORKSPACE_EXTENSIONS = {
            ".java", ".kt", ".kts", ".py", ".ipynb", ".js", ".jsx", ".ts", ".tsx",
            ".html", ".htm", ".css", ".scss", ".json", ".xml", ".yaml", ".yml",
            ".md", ".txt", ".sql", ".sh", ".gradle", ".properties", ".c", ".h",
            ".cpp", ".hpp", ".cs", ".go", ".rs", ".rb", ".php", ".swift", ".dart",
            ".toml", ".ini", ".vue", ".svelte"
    };

    private boolean isWorkspaceTextFile(String name, String mime) {
        String lower = name == null ? "" : name.toLowerCase(Locale.US);
        if (mime != null && (mime.startsWith("image/") || mime.startsWith("audio/")
                || mime.startsWith("video/") || mime.equals("application/pdf")
                || mime.equals("application/zip") || mime.equals("application/octet-stream"))) return false;
        for (String ext : WORKSPACE_EXTENSIONS) if (lower.endsWith(ext)) return true;
        return mime != null && (mime.startsWith("text/") || mime.equals("application/json")
                || mime.equals("application/xml"));
    }

    private void readSafDirectory(Uri treeUri, Uri directoryUri, String prefix,
                                  JSArray output, long[] totalBytes) throws Exception {
        if (output.length() >= MAX_WORKSPACE_FILES) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(
                treeUri, DocumentsContract.getDocumentId(directoryUri));
        try (Cursor cursor = getContext().getContentResolver().query(childrenUri,
                new String[]{DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        DocumentsContract.Document.COLUMN_MIME_TYPE,
                        DocumentsContract.Document.COLUMN_SIZE}, null, null, null)) {
            if (cursor == null) return;
            while (cursor.moveToNext() && output.length() < MAX_WORKSPACE_FILES
                    && totalBytes[0] < MAX_WORKSPACE_TOTAL_BYTES) {
                String documentId = cursor.getString(0);
                String name = cursor.getString(1);
                String mime = cursor.getString(2);
                if (name == null || name.isEmpty() || name.equals(".") || name.equals("..")
                        || name.contains("/") || name.contains("\\\\")) continue;
                Uri child = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    readSafDirectory(treeUri, child, prefix + name + "/", output, totalBytes);
                    continue;
                }
                if (!isWorkspaceTextFile(name, mime)) continue;
                long declaredSize = cursor.isNull(3) ? -1L : cursor.getLong(3);
                if (declaredSize > MAX_WORKSPACE_FILE_BYTES) continue;
                try (InputStream in = getContext().getContentResolver().openInputStream(child)) {
                    if (in == null) continue;
                    java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
                    byte[] chunk = new byte[8192];
                    int count;
                    boolean tooLarge = false;
                    while ((count = in.read(chunk)) != -1) {
                        if (buffer.size() + count > MAX_WORKSPACE_FILE_BYTES
                                || totalBytes[0] + buffer.size() + count > MAX_WORKSPACE_TOTAL_BYTES) {
                            tooLarge = true;
                            break;
                        }
                        buffer.write(chunk, 0, count);
                    }
                    if (tooLarge) continue;
                    byte[] bytes = buffer.toByteArray();
                    String content = new String(bytes, StandardCharsets.UTF_8);
                    // Skip likely binary content rather than displaying corrupted text.
                    if (content.indexOf('\u0000') >= 0) continue;
                    JSObject item = new JSObject();
                    item.put("path", prefix + name);
                    item.put("content", content);
                    output.put(item);
                    totalBytes[0] += bytes.length;
                }
            }
        }
    }

    @PluginMethod
    public void readWorkspaceFilesFromSaf(PluginCall call) {
        String treeValue = call.getString("treeUri", "");
        if (treeValue == null || treeValue.trim().isEmpty()) {
            call.reject("Choose a project folder first.");
            return;
        }
        try {
            Uri treeUri = Uri.parse(treeValue);
            Uri root = DocumentsContract.buildDocumentUriUsingTree(
                    treeUri, DocumentsContract.getTreeDocumentId(treeUri));
            JSArray files = new JSArray();
            long[] totalBytes = new long[]{0L};
            readSafDirectory(treeUri, root, "", files, totalBytes);
            JSObject response = new JSObject();
            response.put("ok", true);
            response.put("files", files);
            response.put("count", files.length());
            response.put("totalBytes", totalBytes[0]);
            response.put("maxFiles", MAX_WORKSPACE_FILES);
            response.put("maxTotalBytes", MAX_WORKSPACE_TOTAL_BYTES);
            call.resolve(response);
        } catch (Exception e) {
            call.reject("Could not read project folder: " + e.getMessage());
        }
    }

    @PluginMethod
    public void saveWorkspaceFilesToSaf(PluginCall call) {
        String treeValue = call.getString("treeUri", "");
        String projectName = call.getString("projectName", "Coding Project");
        JSArray files = call.getArray("files");
        if (treeValue == null || treeValue.trim().isEmpty() || files == null || files.length() == 0) {
            call.reject("Choose a destination folder and provide project files.");
            return;
        }
        if (projectName == null) projectName = "Coding Project";
        projectName = projectName.replaceAll("[^A-Za-z0-9._ -]", "_").trim();
        if (projectName.isEmpty()) projectName = "Coding Project";
        if (projectName.length() > 64) projectName = projectName.substring(0, 64);
        try {
            Uri treeUri = Uri.parse(treeValue);
            Uri root = DocumentsContract.buildDocumentUriUsingTree(
                    treeUri, DocumentsContract.getTreeDocumentId(treeUri));
            Uri projectDir = findOrCreateSafChild(treeUri, root, projectName,
                    DocumentsContract.Document.MIME_TYPE_DIR);
            int written = 0;
            for (int i = 0; i < files.length(); i++) {
                JSObject item = JSObject.fromJSONObject(files.getJSONObject(i));
                String rel = item.getString("path", "");
                String content = item.getString("content", "");
                if (rel == null || rel.trim().isEmpty() || rel.startsWith("/")
                        || rel.contains("..") || rel.contains("\\") || rel.length() > 500) {
                    continue;
                }
                String[] parts = rel.split("/");
                Uri parent = projectDir;
                boolean valid = true;
                for (int p = 0; p < parts.length - 1; p++) {
                    String folder = parts[p].trim();
                    if (folder.isEmpty() || folder.equals(".") || folder.length() > 100) { valid = false; break; }
                    parent = findOrCreateSafChild(treeUri, parent, folder,
                            DocumentsContract.Document.MIME_TYPE_DIR);
                }
                String fileName = parts[parts.length - 1].trim();
                if (!valid || fileName.isEmpty() || fileName.equals(".") || fileName.length() > 180) continue;
                Uri target = findOrCreateSafChild(treeUri, parent, fileName, "text/plain");
                try (java.io.OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
                    if (out == null) throw new Exception("Could not write " + rel);
                    out.write(content.getBytes(StandardCharsets.UTF_8));
                    out.flush();
                }
                written++;
            }
            JSObject response = new JSObject();
            response.put("ok", true);
            response.put("written", written);
            response.put("projectName", projectName);
            response.put("treeUri", treeValue);
            call.resolve(response);
        } catch (Exception e) {
            call.reject("Could not save workspace files to selected folder: " + e.getMessage());
        }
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
            if (contentUriStr != null && !contentUriStr.isEmpty() && contentUriStr.startsWith("content://")) {
                apkUri = Uri.parse(contentUriStr);
            } else if (apkPath != null && !apkPath.isEmpty()) {
                File apkFile = new File(apkPath);
                if (!apkFile.exists()) {
                    call.reject("APK file not found: " + apkPath);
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
        if (depth > 4 || out.length() >= 150) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId);
        String[] proj = {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE
        };
        try (Cursor c = cr.query(childrenUri, proj, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext() && out.length() < 150) {
                String childId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                long size = c.getLong(3);
                if (name == null || WORKSPACE_IGNORED.contains(name)) continue;
                String rel = prefix.isEmpty() ? name : prefix + "/" + name;
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    walkSafTree(cr, treeUri, childId, rel, depth + 1, out);
                } else if (size <= 512L * 1024L) {
                    String lower = name.toLowerCase(Locale.US);
                    if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                            || lower.endsWith(".mp3") || lower.endsWith(".mp4") || lower.endsWith(".zip")
                            || lower.endsWith(".apk") || lower.endsWith(".gguf") || lower.endsWith(".pdf")
                            || lower.endsWith(".so") || lower.endsWith(".jar") || lower.endsWith(".pt")) {
                        continue;
                    }
                    JSObject item = new JSObject();
                    item.put("path", rel);
                    item.put("size", size);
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
        if (treeStr == null || !treeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(relPath)) {
            call.reject("Invalid SAF URI or relative path.");
            return;
        }
        Uri treeUri = Uri.parse(treeStr);
        ContentResolver cr = getContext().getContentResolver();
        try {
            String rootId = DocumentsContract.getTreeDocumentId(treeUri);
            String docId = findSafDocumentId(cr, treeUri, rootId, relPath.split("/"), 0);
            if (docId == null) {
                call.reject("File not found in selected folder: " + relPath);
                return;
            }
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            try (InputStream in = cr.openInputStream(docUri)) {
                if (in == null) {
                    call.reject("Unable to open file stream.");
                    return;
                }
                byte[] buf = new byte[16 * 1024];
                int n;
                int total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > 512 * 1024) {
                        call.reject("File exceeds 512 KB editor limit.");
                        return;
                    }
                    bos.write(buf, 0, n);
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", relPath);
            ret.put("content", bos.toString(StandardCharsets.UTF_8.name()));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed reading SAF file: " + e.getMessage());
        }
    }

    @PluginMethod
    public void writeWorkspaceFile(PluginCall call) {
        String treeStr = call.getString("treeUri", "");
        String relPath = call.getString("relativePath", "");
        String content = call.getString("content", "");
        if (treeStr == null || !treeStr.startsWith("content://") || !isSafeRelativeWorkspacePath(relPath)) {
            call.reject("Invalid SAF URI or relative path.");
            return;
        }
        Uri treeUri = Uri.parse(treeStr);
        ContentResolver cr = getContext().getContentResolver();
        try {
            Uri docUri = ensureSafFileUri(cr, treeUri, relPath);
            try (OutputStream out = cr.openOutputStream(docUri, "wt")) {
                if (out == null) {
                    call.reject("Unable to open output stream for writing.");
                    return;
                }
                out.write((content != null ? content : "").getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("path", relPath);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed writing SAF file: " + e.getMessage());
        }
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
}
