import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { AndroidProject, DbColumn, DbTable, GeneratedFile, ScreenSpec, UiComponent } from '../types/factory';
import { PLUGIN_CATALOG } from '../data/plugins';

function toPackagePath(packageName: string): string {
  return packageName.replace(/\./g, '/');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeIdentifier(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `v_${cleaned}` : cleaned;
}

function renderComponentXml(comp: UiComponent): string {
  const id = safeIdentifier(comp.viewId, comp.id);
  const w = comp.widthMode === 'wrap_content' ? 'wrap_content' : 'match_parent';
  const mt = comp.marginTopDp ?? 12;

  switch (comp.type) {
    case 'toolbar':
      return `    <com.google.android.material.appbar.MaterialToolbar
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="?attr/actionBarSize"
        app:title="${escapeXml(comp.label)}"
        app:titleTextColor="?attr/colorOnSurface" />`;

    case 'input':
      return `    <com.google.android.material.textfield.TextInputLayout
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:hint="${escapeXml(comp.hint || comp.label)}">

        <com.google.android.material.textfield.TextInputEditText
            android:id="@+id/${id}"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:singleLine="true" />
    </com.google.android.material.textfield.TextInputLayout>`;

    case 'card':
      return `    <com.google.android.material.card.MaterialCardView
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        app:cardCornerRadius="12dp"
        app:cardElevation="1dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="vertical"
            android:padding="16dp">

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:text="${escapeXml(comp.label)}"
                android:textSize="16sp"
                android:textStyle="bold" />

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="4dp"
                android:text="${escapeXml(comp.hint || 'Tap to view details')}"
                android:textSize="13sp" />
        </LinearLayout>
    </com.google.android.material.card.MaterialCardView>`;

    case 'tabs': {
      const items = comp.label
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const tabsXml = (items.length > 0 ? items : ['All', 'Saved', 'Recent'])
        .map(
          (tab) => `        <com.google.android.material.tabs.TabItem
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="${escapeXml(tab)}" />`
        )
        .join('\n');
      return `    <com.google.android.material.tabs.TabLayout
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp">
${tabsXml}
    </com.google.android.material.tabs.TabLayout>`;
    }

    case 'list':
      return `    <androidx.recyclerview.widget.RecyclerView
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="220dp"
        android:layout_marginTop="${mt}dp"
        android:contentDescription="${escapeXml(comp.label)}"
        tools:listitem="@android:layout/simple_list_item_2" />`;

    case 'image':
      return `    <ImageView
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="180dp"
        android:layout_marginTop="${mt}dp"
        android:background="?attr/colorSurfaceVariant"
        android:contentDescription="${escapeXml(comp.label)}"
        android:scaleType="centerCrop" />`;

    case 'button':
      return `    <com.google.android.material.button.MaterialButton
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:text="${escapeXml(comp.label)}" />`;

    case 'text':
    default:
      return `    <TextView
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:text="${escapeXml(comp.label)}"
        android:textSize="${comp.textSizeSp ?? 15}sp" />`;
  }
}

export function generateLayoutXml(screen: ScreenSpec): string {
  const body = screen.components.map(renderComponentXml).join('\n\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<ScrollView xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:app="http://schemas.android.com/apk/res-auto"
    xmlns:tools="http://schemas.android.com/tools"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:fillViewport="true">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:padding="16dp">

${body}

    </LinearLayout>
</ScrollView>
`;
}

function kotlinType(col: DbColumn): string {
  return col.nullable ? `${col.type}?` : col.type;
}

function generateRoomEntityKt(pkg: string, table: DbTable): string {
  const fields = table.columns
    .map((c) => {
      const pk = c.isPrimary ? '    @PrimaryKey(autoGenerate = true)\n' : '';
      const def = c.isPrimary
        ? c.type === 'Long'
          ? ' = 0L'
          : c.type === 'Int'
            ? ' = 0'
            : ''
        : c.nullable
          ? ' = null'
          : '';
      return `${pk}    val ${safeIdentifier(c.name, 'field')}: ${kotlinType(c)}${def}`;
    })
    .join(',\n');

  return `package ${pkg}.data.entity

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "${table.tableName}")
data class ${safeIdentifier(table.name, 'Record')}(
${fields}
)
`;
}

function generateRoomDaoKt(pkg: string, table: DbTable): string {
  const entity = safeIdentifier(table.name, 'Record');
  return `package ${pkg}.data.dao

import androidx.room.Dao
import androidx.room.Delete
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import ${pkg}.data.entity.${entity}
import kotlinx.coroutines.flow.Flow

@Dao
interface ${entity}Dao {
    @Query("SELECT * FROM ${table.tableName}")
    fun observeAll(): Flow<List<${entity}>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: ${entity})

    @Delete
    suspend fun delete(item: ${entity})
}
`;
}

function generateRoomDatabaseKt(pkg: string, tables: DbTable[]): string {
  const entityImports = tables
    .map((t) => `import ${pkg}.data.entity.${safeIdentifier(t.name, 'Record')}`)
    .join('\n');
  const daoImports = tables
    .map((t) => `import ${pkg}.data.dao.${safeIdentifier(t.name, 'Record')}Dao`)
    .join('\n');
  const entityClasses = tables
    .map((t) => `${safeIdentifier(t.name, 'Record')}::class`)
    .join(', ');
  const daoMethods = tables
    .map((t) => {
      const n = safeIdentifier(t.name, 'Record');
      const fn = n.charAt(0).toLowerCase() + n.slice(1) + 'Dao';
      return `    abstract fun ${fn}(): ${n}Dao`;
    })
    .join('\n');

  return `package ${pkg}.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
${entityImports}
${daoImports}

@Database(
    entities = [${entityClasses}],
    version = 1,
    exportSchema = true
)
abstract class AppDatabase : RoomDatabase() {
${daoMethods}

    companion object {
        @Volatile
        private var INSTANCE: AppDatabase? = null

        fun getInstance(context: Context): AppDatabase {
            return INSTANCE ?: synchronized(this) {
                Room.databaseBuilder(
                    context.applicationContext,
                    AppDatabase::class.java,
                    "nice_app_factory.db"
                ).build().also { INSTANCE = it }
            }
        }
    }
}
`;
}

function generateMainActivityKt(project: AndroidProject): string {
  const mainScreen = project.screens[0];
  const buttonListeners = (mainScreen?.components || [])
    .filter((c) => c.type === 'button' || c.type === 'card')
    .map(
      (c) => `        binding.${safeIdentifier(c.viewId, c.id)}.setOnClickListener {
            Toast.makeText(this, "${c.label.replace(/"/g, '\\"')}", Toast.LENGTH_SHORT).show()
        }`
    )
    .join('\n');

  const bindingClass = (mainScreen?.layoutName || 'activity_main')
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('') + 'Binding';

  return `package ${project.packageName}

import android.os.Bundle
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import ${project.packageName}.databinding.${bindingClass}

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ${bindingClass}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ${bindingClass}.inflate(layoutInflater)
        setContentView(binding.root)

${buttonListeners || '        // Views synced from Nice App Factory GUI Designer'}
    }
}
`;
}

function generateMainActivityJava(project: AndroidProject): string {
  const mainScreen = project.screens[0];
  const buttonListeners = (mainScreen?.components || [])
    .filter((c) => c.type === 'button' || c.type === 'card')
    .map(
      (c) => `        binding.${safeIdentifier(c.viewId, c.id)}.setOnClickListener(v ->
            Toast.makeText(this, "${c.label.replace(/"/g, '\\"')}", Toast.LENGTH_SHORT).show()
        );`
    )
    .join('\n');

  const bindingClass = (mainScreen?.layoutName || 'activity_main')
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('') + 'Binding';

  return `package ${project.packageName};

import android.os.Bundle;
import android.widget.Toast;
import androidx.appcompat.app.AppCompatActivity;
import ${project.packageName}.databinding.${bindingClass};

public class MainActivity extends AppCompatActivity {

    private ${bindingClass} binding;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ${bindingClass}.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

${buttonListeners || '        // Views synced from Nice App Factory GUI Designer'}
    }
}
`;
}

function generateManifestXml(project: AndroidProject): string {
  const perms = new Set<string>();
  for (const pid of project.plugins) {
    const def = PLUGIN_CATALOG.find((p) => p.id === pid);
    def?.permissions.forEach((perm) => perms.add(perm));
  }

  const permLines = Array.from(perms)
    .map((p) => `    <uses-permission android:name="${p}" />`)
    .join('\n');

  const extraActivities = project.screens
    .slice(1)
    .map((s) => {
      const className = s.name.replace(/[^a-zA-Z0-9]/g, '') + 'Activity';
      return `        <activity android:name=".${className}" android:exported="false" />`;
    })
    .join('\n');

  const mediaService = project.plugins.includes('media3')
    ? `
        <service
            android:name=".service.PlaybackService"
            android:foregroundServiceType="mediaPlayback"
            android:exported="true">
            <intent-filter>
                <action android:name="androidx.media3.session.MediaSessionService" />
            </intent-filter>
        </service>`
    : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

${permLines}

    <application
        android:allowBackup="true"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.NiceAppFactory">

        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
${extraActivities}${mediaService}
    </application>
</manifest>
`;
}

export function generateProjectFiles(project: AndroidProject): GeneratedFile[] {
  const pkgPath = toPackagePath(project.packageName);
  const enabledPlugins = PLUGIN_CATALOG.filter((p) => project.plugins.includes(p.id));
  const hasRoom = project.plugins.includes('room') && project.tables.length > 0;
  const depLines = Array.from(
    new Set([
      'implementation("androidx.core:core-ktx:1.13.1")',
      'implementation("androidx.appcompat:appcompat:1.7.0")',
      'implementation("com.google.android.material:material:1.12.0")',
      'implementation("androidx.constraintlayout:constraintlayout:2.1.4")',
      ...enabledPlugins.flatMap((p) => p.gradleDeps),
    ])
  )
    .map((d) => `    ${d}`)
    .join('\n');

  const ramHeap =
    project.buildConfig.ramProfile === 'low-ram'
      ? '-Xmx1024m'
      : project.buildConfig.ramProfile === 'performance'
        ? '-Xmx4096m'
        : '-Xmx2048m';

  const files: GeneratedFile[] = [
    {
      path: 'settings.gradle.kts',
      language: 'gradle',
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "${project.name.replace(/"/g, '')}"
include(":app")
`,
    },
    {
      path: 'build.gradle.kts',
      language: 'gradle',
      content: `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.20" apply false${
      hasRoom ? '\n    id("com.google.devtools.ksp") version "2.0.20-1.0.25" apply false' : ''
    }
}
`,
    },
    {
      path: 'gradle.properties',
      language: 'properties',
      content: `org.gradle.jvmargs=${ramHeap} -Dfile.encoding=UTF-8
org.gradle.parallel=${project.buildConfig.ramProfile === 'low-ram' ? 'false' : 'true'}
org.gradle.caching=true
android.useAndroidX=true
kotlin.code.style=official
# Set to true once local Maven/Gradle cache is populated:
# offline=${project.buildConfig.offlineCache}
`,
    },
    {
      path: 'app/build.gradle.kts',
      language: 'gradle',
      content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")${hasRoom ? '\n    id("com.google.devtools.ksp")' : ''}
}

android {
    namespace = "${project.packageName}"
    compileSdk = ${project.targetSdk}

    defaultConfig {
        applicationId = "${project.packageName}"
        minSdk = ${project.minSdk}
        targetSdk = ${project.targetSdk}
        versionCode = ${project.buildConfig.versionCode}
        versionName = "${project.buildConfig.versionName}"
    }

    buildFeatures {
        viewBinding = true
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable = true
        }
        release {
            isMinifyEnabled = ${project.buildConfig.minifyEnabled}
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Keep signing keystore credentials outside Git (use env vars or local keystore.properties)
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
${depLines}
}
`,
    },
    {
      path: 'app/proguard-rules.pro',
      language: 'proguard',
      content: `# Keep Room database entities & ViewBinding classes
-keep class ${project.packageName}.data.entity.** { *; }
-keep class ${project.packageName}.databinding.** { *; }
`,
    },
    {
      path: 'app/src/main/AndroidManifest.xml',
      language: 'xml',
      content: generateManifestXml(project),
    },
    {
      path: `app/src/main/java/${pkgPath}/MainActivity.${project.language === 'java' ? 'java' : 'kt'}`,
      language: project.language === 'java' ? 'java' : 'kotlin',
      content:
        project.language === 'java'
          ? generateMainActivityJava(project)
          : generateMainActivityKt(project),
    },
  ];

  // Layout XML for every screen
  for (const screen of project.screens) {
    files.push({
      path: `app/src/main/res/layout/${screen.layoutName}.xml`,
      language: 'xml',
      content: generateLayoutXml(screen),
    });
  }

  // Resources
  files.push(
    {
      path: 'app/src/main/res/values/strings.xml',
      language: 'xml',
      content: `<resources>
    <string name="app_name">${escapeXml(project.name)}</string>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values/colors.xml',
      language: 'xml',
      content: `<resources>
    <color name="brand_primary">${project.primaryColor}</color>
    <color name="surface_dark">#0F172A</color>
    <color name="surface_light">#F8FAFC</color>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values/themes.xml',
      language: 'xml',
      content: `<resources>
    <style name="Theme.NiceAppFactory" parent="Theme.Material3.DayNight.NoActionBar">
        <item name="colorPrimary">@color/brand_primary</item>
    </style>
</resources>
`,
    }
  );

  // Room Database files when Room plugin is enabled
  if (hasRoom) {
    for (const table of project.tables) {
      files.push({
        path: `app/src/main/java/${pkgPath}/data/entity/${safeIdentifier(table.name, 'Record')}.kt`,
        language: 'kotlin',
        content: generateRoomEntityKt(project.packageName, table),
      });
      files.push({
        path: `app/src/main/java/${pkgPath}/data/dao/${safeIdentifier(table.name, 'Record')}Dao.kt`,
        language: 'kotlin',
        content: generateRoomDaoKt(project.packageName, table),
      });
    }
    files.push({
      path: `app/src/main/java/${pkgPath}/data/AppDatabase.kt`,
      language: 'kotlin',
      content: generateRoomDatabaseKt(project.packageName, project.tables),
    });
  }

  // GitHub Actions workflow so pushing the exported project compiles an APK
  files.push({
    path: '.github/workflows/build-android-apk.yml',
    language: 'yaml',
    content: `name: Build ${project.name} APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: 17

      - name: Setup Android SDK
        uses: android-actions/setup-android@v3

      - name: Setup Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: 8.7

      - name: Build Debug APK
        run: gradle assembleDebug --stacktrace

      - name: Upload Debug APK
        uses: actions/upload-artifact@v4
        with:
          name: ${project.name.replace(/[^a-zA-Z0-9-]/g, '-')}-v${project.buildConfig.versionName}-debug-apk
          path: app/build/outputs/apk/debug/app-debug.apk
`,
  });

  // Changelog tracking every iterative build/change
  const changelogLines = (project.revisions || [])
    .map(
      (rev) =>
        `## v${rev.versionName} (build ${rev.versionCode}) — ${rev.timestamp.slice(0, 10)}\n- **Request:** ${rev.prompt}\n- **Summary:** ${rev.summary}\n- **Areas:** ${rev.changedAreas.join(', ')}\n`
    )
    .join('\n');

  files.push({
    path: 'CHANGELOG.md',
    language: 'markdown',
    content: `# ${project.name} — Changelog\n\n${
      changelogLines || `## v${project.buildConfig.versionName} (build ${project.buildConfig.versionCode})\n- Initial Native Android project generated by Nice App Factory.\n`
    }`,
  });

  // Project README
  files.push({
    path: 'README.md',
    language: 'markdown',
    content: `# ${project.name} (v${project.buildConfig.versionName})

Generated by **Nice App Factory** — Native Android project (\`${project.packageName}\`).

## Summary
${project.summary}

## Features
${project.features.map((f) => `- ${f}`).join('\n')}

## Enabled Plugins
${enabledPlugins.map((p) => `- **${p.name}** (${p.license})`).join('\n') || '- Core AndroidX / Material 3'}

## Build APK Locally
\`\`\`bash
gradle assembleDebug${project.buildConfig.offlineCache ? ' --offline' : ''}
\`\`\`

## Build New APK on GitHub Actions
Push this folder (or commit updated revisions from Nice App Factory) to GitHub. The included \`.github/workflows/build-android-apk.yml\` workflow compiles and uploads \`${project.name.replace(/[^a-zA-Z0-9-]/g, '-')}-v${project.buildConfig.versionName}-debug-apk\` automatically.
`,
  });

  // Apply any user or AI-repair overrides
  return files.map((file) => {
    const override = project.fileOverrides[file.path];
    if (typeof override === 'string') {
      return { ...file, content: override, modified: true };
    }
    return file;
  });
}

export async function exportAndroidProjectZip(project: AndroidProject): Promise<string> {
  const files = generateProjectFiles(project);
  const zip = new JSZip();

  for (const file of files) {
    zip.file(file.path, file.content);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'android-app';
  const fileName = `${slug}-v${project.buildConfig.versionName}-build${project.buildConfig.versionCode}.zip`;
  saveAs(blob, fileName);
  return fileName;
}

export interface SecurityFinding {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string;
  file?: string;
}

export function analyzeProjectSecurity(
  project: AndroidProject,
  files: GeneratedFile[]
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const secretPatterns = [
    { regex: /AIza[0-9A-Za-z\-_]{30,}/, label: 'Possible Google API key detected' },
    { regex: /sk-[0-9A-Za-z]{20,}/, label: 'Possible secret API token detected' },
    { regex: /storePassword\s*=\s*"[^"]+"/, label: 'Hardcoded keystore password detected' },
    { regex: /keyPassword\s*=\s*"[^"]+"/, label: 'Hardcoded signing key password detected' },
  ];

  for (const file of files) {
    for (const pat of secretPatterns) {
      if (pat.regex.test(file.content)) {
        findings.push({
          id: `${file.path}-${pat.label}`,
          severity: 'critical',
          title: pat.label,
          detail: 'Move credentials to local keystore.properties or CI environment variables.',
          file: file.path,
        });
      }
    }
    if (/WebView|setJavaScriptEnabled\s*\(\s*true\s*\)/.test(file.content)) {
      findings.push({
        id: `${file.path}-webview`,
        severity: 'warning',
        title: 'WebView JavaScript enabled',
        detail: 'Verify input sanitization and avoid exposing native JS bridges unless strictly required.',
        file: file.path,
      });
    }
  }

  if (project.buildConfig.variant === 'release' && !project.buildConfig.minifyEnabled) {
    findings.push({
      id: 'release-minify',
      severity: 'warning',
      title: 'R8 code shrinking is disabled for Release',
      detail: 'Enable minifyEnabled in Build Engine settings to shrink APK size and obfuscate bytecode.',
      file: 'app/build.gradle.kts',
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: 'clean-scan',
      severity: 'info',
      title: 'No hardcoded secrets or suspicious patterns found',
      detail: `Scanned ${files.length} generated files across ${project.packageName}. Signing keys remain outside source control.`,
    });
  }

  return findings;
}
