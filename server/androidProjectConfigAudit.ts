/**
 * Heuristic Gradle, SDK, dependency and Android permission audit.
 * Warnings are advisory: generated projects may use version catalogs, convention
 * plugins, dynamic feature modules, SAF, or dependencies declared in a parent file.
 */
export type AndroidConfigFinding = {
  severity: 'error' | 'warning';
  file: string;
  message: string;
};
export type AndroidConfigAuditResult = { valid: boolean; findings: AndroidConfigFinding[] };
type ProjectFile = { path: string; content: string };

const norm = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\\/g, '/').trim() : '';

export function auditAndroidProjectConfig(files: ProjectFile[]): AndroidConfigAuditResult {
  const findings: AndroidConfigFinding[] = [];
  const add = (file: string, message: string) => findings.push({ severity: 'warning', file, message });
  const safe = files.filter((f) => norm(f.path) && typeof f.content === 'string');
  if (!safe.length) return { valid: true, findings: [] };

  const gradle = safe.filter((f) => /(^|\/)(?:build\.gradle|build\.gradle\.kts)$/i.test(norm(f.path)));
  const appGradle = gradle.find((f) => /(^|\/)app\/build\.gradle(?:\.kts)?$/i.test(norm(f.path))) || gradle[0];
  const manifest = safe.find((f) => /(^|\/)AndroidManifest\.xml$/i.test(norm(f.path)));
  const kotlinJava = safe.filter((f) => /\.(?:kt|java)$/i.test(norm(f.path)));
  const source = kotlinJava.map((f) => f.content).join('\n');
  const gradleText = gradle.map((f) => f.content).join('\n');
  const allText = safe.map((f) => f.content).join('\n');

  if (kotlinJava.length && !gradle.length) {
    add('(project)', 'No build.gradle/build.gradle.kts supplied; Gradle SDK, plugin and library declarations cannot be verified.');
  } else if (appGradle) {
    const cfg = appGradle.content;
    if (!/\bcompileSdk(?:Version)?\s*(?:=\s*)?\d+/i.test(cfg) && !/compileSdk\s*\(?\s*libs\./i.test(cfg)) {
      add(norm(appGradle.path), 'compileSdk is not directly visible; verify it is supplied by a convention plugin or version catalog.');
    }
    if (!/\bminSdk(?:Version)?\s*(?:=\s*)?\d+/i.test(cfg) && !/minSdk\s*\(?\s*libs\./i.test(cfg)) {
      add(norm(appGradle.path), 'minSdk is not directly visible; verify the Android defaultConfig sets it.');
    }
    if (!/\btargetSdk(?:Version)?\s*(?:=\s*)?\d+/i.test(cfg) && !/targetSdk\s*\(?\s*libs\./i.test(cfg)) {
      add(norm(appGradle.path), 'targetSdk is not directly visible; verify the Android defaultConfig sets it.');
    }
    const min = cfg.match(/\bminSdk(?:Version)?\s*(?:=\s*)?(\d+)/i);
    const target = cfg.match(/\btargetSdk(?:Version)?\s*(?:=\s*)?(\d+)/i);
    if (min && target && Number(min[1]) > Number(target[1])) {
      add(norm(appGradle.path), `minSdk (${min[1]}) is greater than targetSdk (${target[1]}).`);
    }
  }

  const libraries: Array<{ label: string; imports: RegExp; declaration: RegExp }> = [
    { label: 'AndroidX Media3', imports: /\bandroidx\.media3\./, declaration: /androidx\.media3|libs\.media3/i },
    { label: 'CameraX', imports: /\bandroidx\.camera\./, declaration: /androidx\.camera|libs\.camerax/i },
    { label: 'Room', imports: /\bandroidx\.room\./, declaration: /androidx\.room|libs\.room/i },
    { label: 'Lifecycle', imports: /\bandroidx\.lifecycle\./, declaration: /androidx\.lifecycle|libs\.lifecycle/i },
    { label: 'WorkManager', imports: /\bandroidx\.work\./, declaration: /androidx\.work|libs\.work/i },
    { label: 'Material Components', imports: /\bcom\.google\.android\.material\./, declaration: /com\.google\.android\.material|libs\.material/i },
    { label: 'Jetpack Compose', imports: /\bandroidx\.compose\./, declaration: /androidx\.compose|compose-bom|libs\.compose/i },
    { label: 'Gson', imports: /\bcom\.google\.gson\./, declaration: /com\.google\.code\.gson|libs\.gson/i },
    { label: 'Retrofit', imports: /\bretrofit2\./, declaration: /com\.squareup\.retrofit2|libs\.retrofit/i },
    { label: 'OkHttp', imports: /\bokhttp3\./, declaration: /com\.squareup\.okhttp3|libs\.okhttp/i },
  ];
  if (kotlinJava.length && gradle.length) {
    for (const lib of libraries) {
      if (lib.imports.test(source) && !lib.declaration.test(gradleText) && !/\blibs\.versions\.toml\b/i.test(allText)) {
        add('(project)', `Source imports ${lib.label}, but no matching Gradle dependency declaration was found in supplied build files.`);
      }
    }
  }

  if (manifest && kotlinJava.length) {
    const xml = manifest.content;
    const hasPermission = (name: string) => new RegExp(`<uses-permission(?:-sdk-\d+)?\\b[^>]*android:name\\s*=\\s*["']android\\.permission\\.${name}["']`, 'i').test(xml);
    const permissionChecks: Array<{ label: string; code: RegExp; permissions: string[] }> = [
      { label: 'direct camera access', code: /androidx\.camera\.|CameraManager|\bCamera\.open\s*\(/, permissions: ['CAMERA'] },
      { label: 'location access', code: /FusedLocationProviderClient|LocationManager|requestLocationUpdates\s*\(/, permissions: ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION'] },
      { label: 'Bluetooth scan/connect', code: /BluetoothLeScanner|startScan\s*\(|BluetoothGatt|BluetoothAdapter\.getDefaultAdapter/, permissions: ['BLUETOOTH_SCAN', 'BLUETOOTH_CONNECT'] },
      { label: 'posting notifications', code: /NotificationManagerCompat|NotificationCompat\.Builder|\bnotify\s*\(/, permissions: ['POST_NOTIFICATIONS'] },
      { label: 'foreground service', code: /startForeground\s*\(|ServiceInfo\.FOREGROUND_SERVICE_TYPE/, permissions: ['FOREGROUND_SERVICE'] },
    ];
    for (const item of permissionChecks) {
      if (item.code.test(source) && !item.permissions.some(hasPermission)) {
        add(norm(manifest.path), `Source suggests ${item.label}, but no corresponding manifest permission was found (${item.permissions.map((p) => 'android.permission.' + p).join(' or ')}). Confirm runtime permission handling and whether the feature actually needs it.`);
      }
    }
    if (/READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE/.test(source) && !/READ_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE/.test(xml)) {
      add(norm(manifest.path), 'Source references legacy shared-storage permissions, but the manifest does not declare them; prefer Storage Access Framework or verify scoped-storage compatibility.');
    }
  } else if (kotlinJava.length && !manifest) {
    add('(project)', 'No AndroidManifest.xml supplied; feature-specific permission declarations cannot be checked.');
  }

  return { valid: true, findings };
}
