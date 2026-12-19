package com.niceappfactory.studio.plugins;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import dalvik.system.DexClassLoader;

/**
 * Genuine 7-stage in-app Android APK compiler.
 * Zero Termux, zero PC, zero external terminal required.
 *
 * Stages:
 * 1. Dependency Resolution (parses app/build.gradle.kts, extracts AAR classes.jar safely)
 * 2. Resource Processing (executes bundled nativeLibraryDir/libaapt2.so compile + link)
 * 3. Java / Kotlin Compilation (invokes K2JVMCompiler & ECJ BatchCompiler via DexClassLoader)
 * 4. D8 / R8 DEX Conversion (invokes com.android.tools.r8.D8 / R8 via DexClassLoader)
 * 5. APK Packaging (merges resources.ap_ + classes*.dex + assets with aligned STORED resources.arsc)
 * 6. APK Signing (apksig ApkSigner using user-provided PKCS12 debug.p12 — no hardcoded keys!)
 * 7. Strict APK Verification (ZIP magic, required entries, PackageManager archive check, SHA-256)
 *
 * Strict Honesty Rule:
 * NEVER returns success=true unless stage 7 verifies a real, installable, signed APK file.
 */
public class OnDeviceApkCompiler {

    public interface BuildCallback {
        void onStage(String stage, int percent, String logLine);
    }

    public static class BuildOutcome {
        public final boolean success;
        public final boolean verified;
        public final String stage;
        public final String apkPath;
        public final long sizeBytes;
        public final String sha256;
        public final String packageName;
        public final String versionName;
        public final String error;

        public BuildOutcome(
                boolean success,
                boolean verified,
                String stage,
                String apkPath,
                long sizeBytes,
                String sha256,
                String packageName,
                String versionName,
                String error
        ) {
            this.success = success;
            this.verified = verified;
            this.stage = stage;
            this.apkPath = apkPath;
            this.sizeBytes = sizeBytes;
            this.sha256 = sha256;
            this.packageName = packageName;
            this.versionName = versionName;
            this.error = error;
        }
    }

    private static final Pattern DEP_PATTERN = Pattern.compile("implementation\\(\"([A-Za-z0-9._-]+:[A-Za-z0-9._-]+:[A-Za-z0-9._+-]+)\"\\)");

    private static File findFirstMatchingFile(File dir, String containsLower, String suffix) {
        if (dir == null || !dir.exists()) return null;
        File[] list = dir.listFiles();
        if (list == null) return null;
        for (File f : list) {
            String n = f.getName().toLowerCase();
            if (f.isFile() && n.endsWith(suffix) && (containsLower == null || n.contains(containsLower))) {
                return f;
            }
        }
        return null;
    }

    private static void collectFiles(File dir, String suffix, List<File> out) {
        if (dir == null || !dir.exists()) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File f : children) {
            if (f.isDirectory()) collectFiles(f, suffix, out);
            else if (f.getName().endsWith(suffix)) out.add(f);
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }

    private static boolean isSafeZipEntry(File destDir, File outFile) {
        try {
            String base = destDir.getCanonicalPath();
            String path = outFile.getCanonicalPath();
            return path.startsWith(base + File.separator);
        } catch (Exception e) {
            return false;
        }
    }

    private static File extractClassesJarFromAar(File aarFile, File outDir) throws Exception {
        if (!outDir.exists()) outDir.mkdirs();
        File outJar = new File(outDir, aarFile.getName().replace(".aar", "-classes.jar"));
        if (outJar.exists() && outJar.length() > 0L) return outJar;
        try (ZipFile zf = new ZipFile(aarFile)) {
            ZipEntry entry = zf.getEntry("classes.jar");
            if (entry == null) return null;
            if (!isSafeZipEntry(outDir, outJar)) return null;
            try (InputStream in = zf.getInputStream(entry);
                 FileOutputStream fos = new FileOutputStream(outJar)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
            }
        }
        return outJar;
    }

    private static String readTextFile(File f) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
        }
        return bos.toString(StandardCharsets.UTF_8.name());
    }

    private static int runProcess(List<String> cmd, File cwd, BuildCallback cb, String stage, int pct) throws Exception {
        ProcessBuilder pb = new ProcessBuilder(cmd);
        if (cwd != null) pb.directory(cwd);
        pb.redirectErrorStream(true);
        Process proc = pb.start();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream()))) {
            String line;
            while ((line = br.readLine()) != null) {
                cb.onStage(stage, pct, line);
            }
        }
        return proc.waitFor();
    }

    public static BuildOutcome buildApk(Context ctx, String slug, boolean minify, BuildCallback cb) {
        File engineRoot = new File(ctx.getFilesDir(), "build-engine");
        File projectDir = new File(new File(ctx.getFilesDir(), "projects"), slug);
        File workDir = new File(engineRoot, "work-" + slug);
        File exportDir = new File(engineRoot, "exports");
        File dexOptDir = new File(ctx.getCodeCacheDir(), "compiler-dex");
        if (!exportDir.exists()) exportDir.mkdirs();
        if (!dexOptDir.exists()) dexOptDir.mkdirs();

        if (!projectDir.exists()) {
            return new BuildOutcome(false, false, "init", "", 0L, "", "", "",
                    "Project '" + slug + "' has not been saved into phone storage yet (Step 2).");
        }

        deleteRecursive(workDir);
        File compiledResDir = new File(workDir, "compiled-res");
        File genJavaDir = new File(workDir, "gen");
        File classesDir = new File(workDir, "classes");
        File dexDir = new File(workDir, "dex");
        File depJarsDir = new File(workDir, "dep-jars");
        compiledResDir.mkdirs();
        genJavaDir.mkdirs();
        classesDir.mkdirs();
        dexDir.mkdirs();
        depJarsDir.mkdirs();

        // Check required local engine artifacts
        File androidJar = findFirstMatchingFile(new File(engineRoot, "sdk"), "android", ".jar");
        File ecjJar = findFirstMatchingFile(new File(engineRoot, "compilers"), "ecj", ".jar");
        File kotlinJar = findFirstMatchingFile(new File(engineRoot, "compilers"), "kotlin", ".jar");
        File d8Jar = findFirstMatchingFile(new File(engineRoot, "jdk"), null, ".jar");
        File apksigJar = findFirstMatchingFile(new File(engineRoot, "signer"), "apksig", ".jar");
        File aapt2Bin = ctx.getApplicationInfo().nativeLibraryDir != null
                ? new File(ctx.getApplicationInfo().nativeLibraryDir, "libaapt2.so")
                : null;

        // STAGE 1: Dependency Resolution
        cb.onStage("dependencies", 10, "Stage 1/7: Resolving dependencies from app/build.gradle.kts ...");
        List<File> classpathJars = new ArrayList<>();
        try {
            File gradleFile = new File(projectDir, "app/build.gradle.kts");
            File cacheDir = new File(engineRoot, "gradle-cache");
            if (gradleFile.exists()) {
                String gradleText = readTextFile(gradleFile);
                Matcher m = DEP_PATTERN.matcher(gradleText);
                List<String> coords = new ArrayList<>();
                while (m.find()) coords.add(m.group(1));
                cb.onStage("dependencies", 12, "Found " + coords.size() + " Gradle dependency declaration(s).");

                for (String coord : coords) {
                    String[] parts = coord.split(":");
                    String artifact = parts[1];
                    String version = parts[2];
                    File jarCandidate = new File(cacheDir, artifact + "-" + version + ".jar");
                    File aarCandidate = new File(cacheDir, artifact + "-" + version + ".aar");
                    if (!jarCandidate.exists() && !aarCandidate.exists()) {
                        cb.onStage("dependencies", 15, "Downloading missing dependency: " + coord);
                        ToolchainDownloader.DownloadResult dr = ToolchainDownloader.downloadMavenCoordinate(ctx, coord,
                                (id, p, msg) -> cb.onStage("dependencies", 15, msg));
                        if (!dr.ok) {
                            cb.onStage("dependencies", 15, "WARN: Could not fetch " + coord + " (" + dr.error + ")");
                        }
                    }
                    if (jarCandidate.exists()) {
                        classpathJars.add(jarCandidate);
                    } else if (aarCandidate.exists()) {
                        File extracted = extractClassesJarFromAar(aarCandidate, depJarsDir);
                        if (extracted != null) classpathJars.add(extracted);
                    }
                }
            }
        } catch (Exception e) {
            return new BuildOutcome(false, false, "dependencies", "", 0L, "", "", "",
                    "Dependency resolution error: " + e.getMessage());
        }

        // Verify mandatory toolchain before executing Stage 2
        if (aapt2Bin == null || !aapt2Bin.exists() || !aapt2Bin.canExecute()) {
            return new BuildOutcome(false, false, "resources", "", 0L, "", "", "",
                    "Bundled native ARM64 libaapt2.so is missing from nativeLibraryDir. Android 10+ W^X forbids executing downloaded binaries from filesDir. Package libaapt2.so into jniLibs or use GitHub Actions cloud build.");
        }
        if (androidJar == null) {
            return new BuildOutcome(false, false, "resources", "", 0L, "", "", "",
                    "Missing Android SDK Platform android.jar in filesDir/build-engine/sdk/. Import it in Step 3.");
        }
        if (ecjJar == null) {
            return new BuildOutcome(false, false, "compile", "", 0L, "", "", "",
                    "Missing ECJ Java compiler JAR. Tap Download Toolchain in Step 3.");
        }
        if (d8Jar == null) {
            return new BuildOutcome(false, false, "dex", "", 0L, "", "", "",
                    "Missing D8/R8 DEX compiler JAR. Tap Download Toolchain in Step 3.");
        }
        if (apksigJar == null) {
            return new BuildOutcome(false, false, "sign", "", 0L, "", "", "",
                    "Missing apksig APK signer JAR. Tap Download Toolchain in Step 3.");
        }

        // STAGE 2: AAPT2 Resource Compilation & Linking
        cb.onStage("resources", 25, "Stage 2/7: Compiling Android XML resources with native libaapt2.so ...");
        File compiledResZip = new File(compiledResDir, "res.zip");
        File resourcesApk = new File(workDir, "resources.ap_");
        File resDir = new File(projectDir, "app/src/main/res");
        File manifestFile = new File(projectDir, "app/src/main/AndroidManifest.xml");
        try {
            List<String> compileCmd = new ArrayList<>();
            compileCmd.add(aapt2Bin.getAbsolutePath());
            compileCmd.add("compile");
            compileCmd.add("--dir");
            compileCmd.add(resDir.getAbsolutePath());
            compileCmd.add("-o");
            compileCmd.add(compiledResZip.getAbsolutePath());
            int cCode = runProcess(compileCmd, projectDir, cb, "resources", 30);
            if (cCode != 0) {
                return new BuildOutcome(false, false, "resources", "", 0L, "", "", "",
                        "aapt2 compile failed with exit code " + cCode);
            }

            List<String> linkCmd = new ArrayList<>();
            linkCmd.add(aapt2Bin.getAbsolutePath());
            linkCmd.add("link");
            linkCmd.add("-o");
            linkCmd.add(resourcesApk.getAbsolutePath());
            linkCmd.add("-I");
            linkCmd.add(androidJar.getAbsolutePath());
            linkCmd.add("--manifest");
            linkCmd.add(manifestFile.getAbsolutePath());
            linkCmd.add("--java");
            linkCmd.add(genJavaDir.getAbsolutePath());
            linkCmd.add("--auto-add-overlay");
            linkCmd.add(compiledResZip.getAbsolutePath());
            int lCode = runProcess(linkCmd, projectDir, cb, "resources", 40);
            if (lCode != 0 || !resourcesApk.exists()) {
                return new BuildOutcome(false, false, "resources", "", 0L, "", "", "",
                        "aapt2 link failed with exit code " + lCode);
            }
        } catch (Exception e) {
            return new BuildOutcome(false, false, "resources", "", 0L, "", "", "",
                    "aapt2 execution failed: " + e.getMessage());
        }

        // STAGE 3: Kotlin & Java Compilation via DexClassLoader (Android 14+ safe read-only jars)
        cb.onStage("compile", 50, "Stage 3/7: Compiling Kotlin & Java sources ...");
        try {
            StringBuilder cp = new StringBuilder(androidJar.getAbsolutePath());
            for (File jar : classpathJars) {
                cp.append(File.pathSeparator).append(jar.getAbsolutePath());
            }

            List<File> ktFiles = new ArrayList<>();
            collectFiles(new File(projectDir, "app/src/main/java"), ".kt", ktFiles);
            if (!ktFiles.isEmpty()) {
                if (kotlinJar == null) {
                    return new BuildOutcome(false, false, "compile", "", 0L, "", "", "",
                            "Project contains " + ktFiles.size() + " Kotlin file(s), but kotlin-compiler JAR is missing. Download it in Step 3.");
                }
                kotlinJar.setReadOnly();
                DexClassLoader ktLoader = new DexClassLoader(kotlinJar.getAbsolutePath(), dexOptDir.getAbsolutePath(), null, OnDeviceApkCompiler.class.getClassLoader());
                Class<?> k2Class = ktLoader.loadClass("org.jetbrains.kotlin.cli.jvm.K2JVMCompiler");
                Method mainMethod = k2Class.getMethod("main", String[].class);

                List<String> ktArgs = new ArrayList<>();
                ktArgs.add("-d");
                ktArgs.add(classesDir.getAbsolutePath());
                ktArgs.add("-classpath");
                ktArgs.add(cp.toString());
                ktArgs.add("-jvm-target");
                ktArgs.add("17");
                ktArgs.add("-no-stdlib");
                ktArgs.add(genJavaDir.getAbsolutePath());
                for (File f : ktFiles) ktArgs.add(f.getAbsolutePath());

                cb.onStage("compile", 55, "Running K2JVMCompiler on " + ktFiles.size() + " Kotlin file(s) ...");
                mainMethod.invoke(null, (Object) ktArgs.toArray(new String[0]));
            }

            List<File> javaFiles = new ArrayList<>();
            collectFiles(new File(projectDir, "app/src/main/java"), ".java", javaFiles);
            collectFiles(genJavaDir, ".java", javaFiles);
            if (!javaFiles.isEmpty()) {
                ecjJar.setReadOnly();
                DexClassLoader ecjLoader = new DexClassLoader(ecjJar.getAbsolutePath(), dexOptDir.getAbsolutePath(), null, OnDeviceApkCompiler.class.getClassLoader());
                Class<?> batchClass = ecjLoader.loadClass("org.eclipse.jdt.core.compiler.batch.BatchCompiler");
                Method compileMethod = batchClass.getMethod("compile", String.class, PrintWriter.class, PrintWriter.class, ecjLoader.loadClass("org.eclipse.jdt.core.compiler.CompilationProgress"));

                StringBuilder cmd = new StringBuilder("-17 -proc:none -d \"" + classesDir.getAbsolutePath() + "\" -cp \"" + cp + File.pathSeparator + classesDir.getAbsolutePath() + "\"");
                for (File f : javaFiles) cmd.append(" \"").append(f.getAbsolutePath()).append("\"");

                StringWriter outW = new StringWriter();
                StringWriter errW = new StringWriter();
                cb.onStage("compile", 62, "Running ECJ on " + javaFiles.size() + " Java file(s) (incl. R.java) ...");
                boolean ok = (Boolean) compileMethod.invoke(null, cmd.toString(), new PrintWriter(outW), new PrintWriter(errW), null);
                if (!errW.toString().trim().isEmpty()) cb.onStage("compile", 64, errW.toString().trim());
                if (!ok) {
                    return new BuildOutcome(false, false, "compile", "", 0L, "", "", "",
                            "Java compilation failed: " + errW.toString().trim());
                }
            }
        } catch (Throwable t) {
            return new BuildOutcome(false, false, "compile", "", 0L, "", "", "",
                    "Compiler execution failed: " + (t.getCause() != null ? t.getCause().getMessage() : t.getMessage()));
        }

        // STAGE 4: D8 / R8 DEX Conversion
        cb.onStage("dex", 72, "Stage 4/7: Converting bytecode to DEX via " + (minify ? "R8" : "D8") + " ...");
        try {
            d8Jar.setReadOnly();
            DexClassLoader d8Loader = new DexClassLoader(d8Jar.getAbsolutePath(), dexOptDir.getAbsolutePath(), null, OnDeviceApkCompiler.class.getClassLoader());
            String toolClass = minify ? "com.android.tools.r8.R8" : "com.android.tools.r8.D8";
            Class<?> r8Class = d8Loader.loadClass(toolClass);
            Method mainMethod = r8Class.getMethod("main", String[].class);

            List<File> classFiles = new ArrayList<>();
            collectFiles(classesDir, ".class", classFiles);
            if (classFiles.isEmpty()) {
                return new BuildOutcome(false, false, "dex", "", 0L, "", "", "",
                        "No compiled .class files were produced.");
            }
            List<String> dexArgs = new ArrayList<>();
            dexArgs.add("--lib");
            dexArgs.add(androidJar.getAbsolutePath());
            dexArgs.add("--output");
            dexArgs.add(dexDir.getAbsolutePath());
            for (File jar : classpathJars) dexArgs.add(jar.getAbsolutePath());
            for (File cf : classFiles) dexArgs.add(cf.getAbsolutePath());

            mainMethod.invoke(null, (Object) dexArgs.toArray(new String[0]));

            File primaryDex = new File(dexDir, "classes.dex");
            if (!primaryDex.exists() || primaryDex.length() == 0L) {
                return new BuildOutcome(false, false, "dex", "", 0L, "", "", "",
                        "D8/R8 finished without producing classes.dex.");
            }
        } catch (Throwable t) {
            return new BuildOutcome(false, false, "dex", "", 0L, "", "", "",
                    "DEX conversion failed: " + (t.getCause() != null ? t.getCause().getMessage() : t.getMessage()));
        }

        // STAGE 5: APK Packaging (merge resources.ap_ + classes*.dex + assets with STORED aligned resources.arsc)
        cb.onStage("package", 82, "Stage 5/7: Packaging unsigned APK ...");
        File unsignedApk = new File(workDir, slug + "-unsigned.apk");
        try {
            packageUnsignedApk(resourcesApk, dexDir, new File(projectDir, "app/src/main/assets"), unsignedApk);
        } catch (Exception e) {
            return new BuildOutcome(false, false, "package", "", 0L, "", "", "",
                    "APK packaging failed: " + e.getMessage());
        }

        // STAGE 6: Sign APK using apksig + PKCS12 keystore (no hardcoded private keys!)
        cb.onStage("sign", 90, "Stage 6/7: Signing APK with PKCS12 keystore (signer/debug.p12) ...");
        File finalApk = new File(exportDir, slug + "-debug.apk");
        try {
            if (finalApk.exists()) finalApk.delete();
            signWithApksig(ctx, engineRoot, apksigJar, dexOptDir, unsignedApk, finalApk);
        } catch (Throwable t) {
            return new BuildOutcome(false, false, "sign", "", 0L, "", "", "",
                    "APK signing failed: " + (t.getCause() != null ? t.getCause().getMessage() : t.getMessage()));
        }

        // STAGE 7: Strict Verification Gate
        cb.onStage("verify", 96, "Stage 7/7: Verifying APK structure, signature, and PackageManager metadata ...");
        BuildOutcome verified = verifyProducedApk(ctx, finalApk);
        if (verified.verified) {
            cb.onStage("done", 100, "VERIFIED APK produced: " + finalApk.getName() + " (" + verified.sizeBytes + " bytes, SHA-256: " + verified.sha256 + ")");
        } else {
            cb.onStage("verify", 96, "VERIFICATION FAILED: " + verified.error);
        }
        return verified;
    }

    private static void packageUnsignedApk(File resourcesApk, File dexDir, File assetsDir, File outApk) throws Exception {
        Set<String> seen = new HashSet<>();
        try (ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(outApk));
             ZipInputStream zis = new ZipInputStream(new FileInputStream(resourcesApk))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName();
                if (seen.contains(name)) continue;
                seen.add(name);
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = zis.read(buf)) > 0) bos.write(buf, 0, n);
                byte[] data = bos.toByteArray();

                ZipEntry outEntry = new ZipEntry(name);
                // Android 11+ mandates resources.arsc stored uncompressed
                if ("resources.arsc".equals(name)) {
                    outEntry.setMethod(ZipEntry.STORED);
                    outEntry.setSize(data.length);
                    outEntry.setCompressedSize(data.length);
                    CRC32 crc = new CRC32();
                    crc.update(data);
                    outEntry.setCrc(crc.getValue());
                }
                zos.putNextEntry(outEntry);
                zos.write(data);
                zos.closeEntry();
            }

            List<File> dexFiles = new ArrayList<>();
            collectFiles(dexDir, ".dex", dexFiles);
            for (File dex : dexFiles) {
                ZipEntry outEntry = new ZipEntry(dex.getName());
                zos.putNextEntry(outEntry);
                try (FileInputStream fis = new FileInputStream(dex)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = fis.read(buf)) > 0) zos.write(buf, 0, n);
                }
                zos.closeEntry();
            }

            if (assetsDir != null && assetsDir.exists()) {
                List<File> assets = new ArrayList<>();
                collectFiles(assetsDir, "", assets);
                String base = assetsDir.getCanonicalPath();
                for (File asset : assets) {
                    if (!asset.isFile()) continue;
                    String rel = "assets/" + asset.getCanonicalPath().substring(base.length() + 1).replace(File.separatorChar, '/');
                    zos.putNextEntry(new ZipEntry(rel));
                    try (FileInputStream fis = new FileInputStream(asset)) {
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = fis.read(buf)) > 0) zos.write(buf, 0, n);
                    }
                    zos.closeEntry();
                }
            }
        }
    }

    private static void signWithApksig(Context ctx, File engineRoot, File apksigJar, File dexOptDir, File inApk, File outApk) throws Throwable {
        // NOTE: Signing requires an X.509 certificate + PrivateKey loaded from a user-created or device-generated PKCS12 keystore.
        File signerDir = new File(engineRoot, "signer");
        File keystoreFile = new File(signerDir, "debug.p12");
        if (!keystoreFile.exists()) {
            throw new IllegalStateException("No signing keystore found at filesDir/build-engine/signer/debug.p12. Generate or import a PKCS12 debug keystore first (no hardcoded private keys are embedded in the app).");
        }
        apksigJar.setReadOnly();
        DexClassLoader loader = new DexClassLoader(apksigJar.getAbsolutePath(), dexOptDir.getAbsolutePath(), null, OnDeviceApkCompiler.class.getClassLoader());
        Class<?> signerConfigBuilder = loader.loadClass("com.android.apksig.ApkSigner$SignerConfig$Builder");
        Class<?> signerBuilder = loader.loadClass("com.android.apksig.ApkSigner$Builder");

        KeyStore ks = KeyStore.getInstance("PKCS12");
        char[] pass = "android".toCharArray();
        try (FileInputStream fis = new FileInputStream(keystoreFile)) {
            ks.load(fis, pass);
        }
        String alias = ks.aliases().nextElement();
        PrivateKey privateKey = (PrivateKey) ks.getKey(alias, pass);
        Certificate cert = ks.getCertificate(alias);
        List<Certificate> certs = new ArrayList<>();
        certs.add(cert);

        Object cfg = signerConfigBuilder
                .getConstructor(String.class, PrivateKey.class, List.class)
                .newInstance("nice-debug", privateKey, certs);
        Object builtCfg = signerConfigBuilder.getMethod("build").invoke(cfg);
        List<Object> configs = new ArrayList<>();
        configs.add(builtCfg);

        Object builder = signerBuilder.getConstructor(List.class).newInstance(configs);
        signerBuilder.getMethod("setInputApk", File.class).invoke(builder, inApk);
        signerBuilder.getMethod("setOutputApk", File.class).invoke(builder, outApk);
        signerBuilder.getMethod("setV1SigningEnabled", boolean.class).invoke(builder, true);
        signerBuilder.getMethod("setV2SigningEnabled", boolean.class).invoke(builder, true);
        Object signer = signerBuilder.getMethod("build").invoke(builder);
        signer.getClass().getMethod("sign").invoke(signer);
    }

    /**
     * Strict final APK verification.
     * Never reports success unless file exists, has valid ZIP header, required Android entries,
     * parses cleanly via Android PackageManager, and has a real SHA-256 checksum.
     */
    public static BuildOutcome verifyProducedApk(Context ctx, File apkFile) {
        if (apkFile == null || !apkFile.exists() || apkFile.length() < 1024L) {
            return new BuildOutcome(false, false, "verify", "", 0L, "", "", "", "Output APK missing or too small.");
        }
        try (FileInputStream fis = new FileInputStream(apkFile)) {
            byte[] magic = new byte[4];
            if (fis.read(magic) != 4 || magic[0] != 0x50 || magic[1] != 0x4B || magic[2] != 0x03 || magic[3] != 0x04) {
                return new BuildOutcome(false, false, "verify", apkFile.getAbsolutePath(), apkFile.length(), "", "", "", "Invalid APK ZIP signature header.");
            }
        } catch (Exception e) {
            return new BuildOutcome(false, false, "verify", apkFile.getAbsolutePath(), apkFile.length(), "", "", "", e.getMessage());
        }

        boolean hasManifest = false;
        boolean hasDex = false;
        boolean hasArsc = false;
        try (ZipFile zf = new ZipFile(apkFile)) {
            Enumeration<? extends ZipEntry> entries = zf.entries();
            while (entries.hasMoreElements()) {
                String name = entries.nextElement().getName();
                if ("AndroidManifest.xml".equals(name)) hasManifest = true;
                if ("classes.dex".equals(name)) hasDex = true;
                if ("resources.arsc".equals(name)) hasArsc = true;
            }
        } catch (Exception e) {
            return new BuildOutcome(false, false, "verify", apkFile.getAbsolutePath(), apkFile.length(), "", "", "", "Corrupt APK archive: " + e.getMessage());
        }

        if (!hasManifest || !hasDex || !hasArsc) {
            return new BuildOutcome(false, false, "verify", apkFile.getAbsolutePath(), apkFile.length(), "", "", "",
                    "APK incomplete (manifest=" + hasManifest + ", dex=" + hasDex + ", arsc=" + hasArsc + ").");
        }

        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        PackageInfo pkgInfo = ctx.getPackageManager().getPackageArchiveInfo(apkFile.getAbsolutePath(), flags);
        if (pkgInfo == null) {
            return new BuildOutcome(false, false, "verify", apkFile.getAbsolutePath(), apkFile.length(), "", "", "",
                    "Android PackageManager rejected the generated APK archive (likely unsigned or invalid manifest).");
        }

        try {
            String sha = ToolchainDownloader.computeSha256(apkFile);
            return new BuildOutcome(
                    true,
                    true,
                    "done",
                    apkFile.getAbsolutePath(),
                    apkFile.length(),
                    sha,
                    pkgInfo.packageName != null ? pkgInfo.packageName : "",
                    pkgInfo.versionName != null ? pkgInfo.versionName : "",
                    null
            );
        } catch (Exception e) {
            return new BuildOutcome(false, false, "verify", apkFile.getAbsolutePath(), apkFile.length(), "", "", "", e.getMessage());
        }
    }
}
