package com.niceappfactory.studio.plugins;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.List;

/**
 * Native Capacitor plugin enabling mobile-first Android capabilities directly on the phone:
 * - Hardware/RAM/Storage/ABI probing & Termux/Shizuku detection
 * - Native SAF folder picker (internal storage + SD cards) with persistable URI permissions
 * - Native APK installer intent via FileProvider (checks canRequestPackageInstalls)
 * - Non-ADB historical process crash reasons (Android 11+ ApplicationExitInfo)
 */
@CapacitorPlugin(name = "MobileBuilder")
public class MobileBuilderPlugin extends Plugin {

    private static final String TERMUX_PKG = "com.termux";
    private static final String SHIZUKU_PKG = "moe.shizuku.privileged.api";

    private boolean isPackageInstalled(String pkg) {
        try {
            getContext().getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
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

        ret.put("termuxInstalled", isPackageInstalled(TERMUX_PKG));
        ret.put("shizukuInstalled", isPackageInstalled(SHIZUKU_PKG));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ret.put("canRequestPackageInstalls", ctx.getPackageManager().canRequestPackageInstalls());
        } else {
            ret.put("canRequestPackageInstalls", true);
        }

        // Real non-ADB runtime crash history (Android 11+ supported API)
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
                // Keep empty if restricted by OEM
            }
        }
        ret.put("recentExitReasons", exitReasons);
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
            // Some OEM document providers do not persist grants
        }
        JSObject ret = new JSObject();
        ret.put("uri", treeUri.toString());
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

    @PluginMethod
    public void openTermux(PluginCall call) {
        if (!isPackageInstalled(TERMUX_PKG)) {
            call.reject("Termux is not installed on this phone.");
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
