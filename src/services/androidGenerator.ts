import JSZip from 'jszip';
import { saveOrShareBlob } from './aiClient';
import {
  AndroidProject,
  DbColumn,
  DbTable,
  GeneratedFile,
  QualityCheckItem,
  ScreenSpec,
  UiComponent,
} from '../types/factory';
import { PLUGIN_CATALOG } from '../data/plugins';
import {
  detectRequiredDomainEngines,
  generateDomainEngineFiles,
  getDomainEngineDescriptors,
  getDomainEngineJUnitImports,
  getDomainEngineJUnitTests,
} from './nativeDomainEngines';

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

function escapeKotlin(str: string | undefined): string {
  return String(str ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function safeIdentifier(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `v_${cleaned}` : cleaned;
}

/**
 * Matches Android ViewBinding's snake_case XML ID -> camelCase Kotlin/Java property conversion
 * (e.g. btn_convert_pick_input -> btnConvertPickInput, input_editor_start_ms -> inputEditorStartMs).
 */
function toBindingField(raw: string, fallback: string): string {
  const id = safeIdentifier(raw, fallback);
  if (!id.includes('_')) return id;
  const parts = id.split('_').filter(Boolean);
  if (parts.length === 0) return fallback;
  return parts
    .map((part, idx) =>
      idx === 0
        ? part.charAt(0).toLowerCase() + part.slice(1)
        : part.charAt(0).toUpperCase() + part.slice(1)
    )
    .join('');
}

function toClassName(name: string, fallback = 'Sub'): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');
  return cleaned || fallback;
}

function toBindingClass(layoutName: string): string {
  return (
    layoutName
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('') + 'Binding'
  );
}

interface LayoutRenderOptions {
  packageName?: string;
  enableWaveformView?: boolean;
}

function renderComponentXml(comp: UiComponent, opts?: LayoutRenderOptions): string {
  const id = safeIdentifier(comp.viewId, comp.id);
  const w = comp.widthMode === 'wrap_content' ? 'wrap_content' : 'match_parent';
  const mt = comp.marginTopDp ?? 12;

  if (opts?.enableWaveformView && comp.viewId === 'waveformCanvasSlot' && opts.packageName) {
    return `    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:background="?attr/colorSurfaceVariant"
        android:orientation="vertical"
        android:padding="12dp">

        <${opts.packageName}.media.WaveformView
            android:id="@+id/${id}"
            android:layout_width="match_parent"
            android:layout_height="156dp"
            android:contentDescription="${escapeXml(comp.label)}" />

        <TextView
            android:id="@+id/${id}_caption"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="6dp"
            android:text="Select an MP3 to decode real PCM waveform · Tap to seek"
            android:textAppearance="?attr/textAppearanceBodySmall"
            android:textColor="?attr/colorOnSurfaceVariant" />
    </LinearLayout>`;
  }

  if (opts?.enableWaveformView && comp.viewId === 'playbackStatusRow') {
    return `    <com.google.android.material.card.MaterialCardView
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        app:cardCornerRadius="@dimen/card_radius"
        app:cardElevation="0dp"
        app:strokeColor="?attr/colorOutlineVariant"
        app:strokeWidth="1dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="vertical"
            android:padding="@dimen/space_md">

            <TextView
                android:id="@+id/playbackTrackTitle"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:ellipsize="end"
                android:maxLines="1"
                android:text="No audio selected"
                android:textAppearance="?attr/textAppearanceTitleMedium"
                android:textStyle="bold" />

            <SeekBar
                android:id="@+id/playbackSeekBar"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="10dp"
                android:max="1000"
                android:progress="0" />

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="horizontal">

                <TextView
                    android:id="@+id/playbackPositionText"
                    android:layout_width="0dp"
                    android:layout_height="wrap_content"
                    android:layout_weight="1"
                    android:text="00:00"
                    android:textAppearance="?attr/textAppearanceBodySmall"
                    android:textColor="?attr/colorOnSurfaceVariant" />

                <TextView
                    android:id="@+id/playbackDurationText"
                    android:layout_width="wrap_content"
                    android:layout_height="wrap_content"
                    android:text="00:00"
                    android:textAppearance="?attr/textAppearanceBodySmall"
                    android:textColor="?attr/colorOnSurfaceVariant" />
            </LinearLayout>

            <TextView
                android:id="@+id/playbackVolumeLabel"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="12dp"
                android:text="Volume: 100%"
                android:textAppearance="?attr/textAppearanceBodySmall"
                android:textColor="?attr/colorOnSurfaceVariant" />

            <SeekBar
                android:id="@+id/playbackVolumeBar"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="4dp"
                android:max="100"
                android:progress="100" />
        </LinearLayout>
    </com.google.android.material.card.MaterialCardView>`;
  }

  switch (comp.type) {
    case 'toolbar':
      return `    <com.google.android.material.appbar.MaterialToolbar
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="?attr/actionBarSize"
        android:background="?attr/colorSurface"
        app:title="${escapeXml(comp.label)}"
        app:titleCentered="false"
        app:titleTextColor="?attr/colorOnSurface" />`;

    case 'stat_row': {
      const stats = comp.label
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const boxes = (stats.length > 0 ? stats.slice(0, 3) : ['Total: 0', 'Active: 0', 'Today: 0'])
        .map((entry, idx) => {
          const [k, v] = entry.includes(':') ? entry.split(':') : [entry, '—'];
          return `        <com.google.android.material.card.MaterialCardView
            android:layout_width="0dp"
            android:layout_height="wrap_content"
            android:layout_weight="1"${idx > 0 ? '\n            android:layout_marginStart="8dp"' : ''}
            app:cardCornerRadius="@dimen/card_radius"
            app:cardElevation="0dp"
            app:strokeColor="?attr/colorOutlineVariant"
            app:strokeWidth="1dp">

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:orientation="vertical"
                android:padding="12dp">

                <TextView
                    android:layout_width="wrap_content"
                    android:layout_height="wrap_content"
                    android:text="${escapeXml((v || '0').trim())}"
                    android:textAppearance="?attr/textAppearanceTitleMedium"
                    android:textStyle="bold" />

                <TextView
                    android:layout_width="wrap_content"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="2dp"
                    android:text="${escapeXml((k || 'Metric').trim())}"
                    android:textAppearance="?attr/textAppearanceBodySmall"
                    android:textColor="?attr/colorOnSurfaceVariant" />
            </LinearLayout>
        </com.google.android.material.card.MaterialCardView>`;
        })
        .join('\n');

      return `    <LinearLayout
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:orientation="horizontal">
${boxes}
    </LinearLayout>`;
    }

    case 'input':
      return `    <com.google.android.material.textfield.TextInputLayout
        style="@style/Widget.Material3.TextInputLayout.OutlinedBox"
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        app:boxCornerRadiusTopStart="@dimen/control_radius"
        app:boxCornerRadiusTopEnd="@dimen/control_radius"
        app:boxCornerRadiusBottomStart="@dimen/control_radius"
        app:boxCornerRadiusBottomEnd="@dimen/control_radius"
        android:hint="${escapeXml(comp.hint || comp.label)}">

        <com.google.android.material.textfield.TextInputEditText
            android:id="@+id/${id}"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:singleLine="true" />
    </com.google.android.material.textfield.TextInputLayout>`;

    case 'chip_group': {
      const chips = comp.label
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const chipXml = (chips.length > 0 ? chips : ['All', 'Recent', 'Favorites'])
        .map(
          (chip, i) => `        <com.google.android.material.chip.Chip
            style="@style/Widget.Material3.Chip.Filter"
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:checked="${i === 0 ? 'true' : 'false'}"
            android:text="${escapeXml(chip)}" />`
        )
        .join('\n');
      return `    <com.google.android.material.chip.ChipGroup
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        app:singleSelection="true">
${chipXml}
    </com.google.android.material.chip.ChipGroup>`;
    }

    case 'switch':
      return `    <com.google.android.material.materialswitch.MaterialSwitch
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:minHeight="@dimen/touch_target"
        android:text="${escapeXml(comp.label)}"
        android:textAppearance="?attr/textAppearanceBodyLarge" />`;

    case 'card':
      return `    <com.google.android.material.card.MaterialCardView
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:clickable="true"
        android:focusable="true"
        app:cardCornerRadius="@dimen/card_radius"
        app:cardElevation="0dp"
        app:strokeColor="?attr/colorOutlineVariant"
        app:strokeWidth="1dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="vertical"
            android:padding="@dimen/space_md">

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:text="${escapeXml(comp.label)}"
                android:textAppearance="?attr/textAppearanceTitleMedium"
                android:textStyle="bold" />

            <TextView
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="4dp"
                android:text="${escapeXml(comp.hint || 'Tap to open details')}"
                android:textAppearance="?attr/textAppearanceBodyMedium"
                android:textColor="?attr/colorOnSurfaceVariant" />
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
        android:layout_marginTop="${mt}dp"
        app:tabMode="scrollable">
${tabsXml}
    </com.google.android.material.tabs.TabLayout>`;
    }

    case 'list':
      return `    <androidx.recyclerview.widget.RecyclerView
        android:id="@+id/${id}"
        android:layout_width="match_parent"
        android:layout_height="260dp"
        android:layout_marginTop="${mt}dp"
        android:clipToPadding="false"
        android:contentDescription="${escapeXml(comp.label)}"
        tools:listitem="@layout/item_record" />`;

    case 'image':
      return `    <com.google.android.material.imageview.ShapeableImageView
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="180dp"
        android:layout_marginTop="${mt}dp"
        android:background="?attr/colorSurfaceVariant"
        android:contentDescription="${escapeXml(comp.label)}"
        android:scaleType="centerCrop"
        app:shapeAppearanceOverlay="@style/ShapeAppearance.Material3.Corner.Medium" />`;

    case 'fab':
      return `    <com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton
        android:id="@+id/${id}"
        android:layout_width="wrap_content"
        android:layout_height="wrap_content"
        android:layout_gravity="end"
        android:layout_marginTop="${mt}dp"
        android:text="${escapeXml(comp.label)}"
        app:icon="@drawable/ic_add" />`;

    case 'button':
      return `    <com.google.android.material.button.MaterialButton
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:minHeight="@dimen/touch_target"
        android:text="${escapeXml(comp.label)}"
        app:cornerRadius="@dimen/control_radius" />`;

    case 'text':
    default:
      return `    <TextView
        android:id="@+id/${id}"
        android:layout_width="${w}"
        android:layout_height="wrap_content"
        android:layout_marginTop="${mt}dp"
        android:text="${escapeXml(comp.label)}"
        android:textAppearance="?attr/textAppearanceBodyLarge"
        android:textSize="${comp.textSizeSp ?? 15}sp" />`;
  }
}

export function generateLayoutXml(screen: ScreenSpec, opts?: LayoutRenderOptions): string {
  const body = screen.components.map((c) => renderComponentXml(c, opts)).join('\n\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<androidx.core.widget.NestedScrollView xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:app="http://schemas.android.com/apk/res-auto"
    xmlns:tools="http://schemas.android.com/tools"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="?android:attr/colorBackground"
    android:fillViewport="true">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:padding="@dimen/space_md">

${body}

    </LinearLayout>
</androidx.core.widget.NestedScrollView>
`;
}

function generateRecordAdapterKt(pkg: string): string {
  return `package ${pkg}.ui

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import ${pkg}.databinding.ItemRecordBinding

data class UiRecord(
    val id: Long,
    val title: String,
    val subtitle: String,
    val uriString: String = ""
)

class RecordAdapter(
    private val onClick: (UiRecord) -> Unit,
    private val onLongClick: (UiRecord) -> Unit = {}
) : RecyclerView.Adapter<RecordAdapter.VH>() {

    private val items = mutableListOf<UiRecord>()
    private val allItems = mutableListOf<UiRecord>()

    fun submitList(list: List<UiRecord>) {
        allItems.clear()
        allItems.addAll(list)
        items.clear()
        items.addAll(list)
        notifyDataSetChanged()
    }

    fun addItem(title: String, subtitle: String, uriString: String = "") {
        val next = UiRecord(System.currentTimeMillis(), title, subtitle, uriString)
        allItems.add(0, next)
        items.add(0, next)
        notifyItemInserted(0)
    }

    fun removeItem(item: UiRecord) {
        allItems.removeAll { it.id == item.id && it.uriString == item.uriString }
        val idx = items.indexOfFirst { it.id == item.id && it.uriString == item.uriString }
        if (idx >= 0) {
            items.removeAt(idx)
            notifyItemRemoved(idx)
        } else {
            notifyDataSetChanged()
        }
    }

    fun filter(query: String) {
        val q = query.trim().lowercase()
        items.clear()
        if (q.isEmpty()) {
            items.addAll(allItems)
        } else {
            items.addAll(allItems.filter {
                it.title.lowercase().contains(q) || it.subtitle.lowercase().contains(q)
            })
        }
        notifyDataSetChanged()
    }

    inner class VH(val binding: ItemRecordBinding) : RecyclerView.ViewHolder(binding.root)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val binding = ItemRecordBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        return VH(binding)
    }

    override fun onBindViewHolder(holder: VH, position: Int) {
        val item = items[position]
        holder.binding.recordTitle.text = item.title
        holder.binding.recordSubtitle.text = item.subtitle
        holder.binding.root.setOnClickListener { onClick(item) }
        holder.binding.root.setOnLongClickListener {
            onLongClick(item)
            true
        }
    }

    override fun getItemCount(): Int = items.size
}
`;
}

function generateItemRecordXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<com.google.android.material.card.MaterialCardView xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:app="http://schemas.android.com/apk/res-auto"
    android:layout_width="match_parent"
    android:layout_height="wrap_content"
    android:layout_marginBottom="8dp"
    android:clickable="true"
    android:focusable="true"
    app:cardCornerRadius="@dimen/card_radius"
    app:cardElevation="0dp"
    app:strokeColor="?attr/colorOutlineVariant"
    app:strokeWidth="1dp">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:padding="14dp">

        <TextView
            android:id="@+id/recordTitle"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:textAppearance="?attr/textAppearanceTitleSmall"
            android:textStyle="bold" />

        <TextView
            android:id="@+id/recordSubtitle"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="2dp"
            android:textAppearance="?attr/textAppearanceBodySmall"
            android:textColor="?attr/colorOnSurfaceVariant" />
    </LinearLayout>
</com.google.android.material.card.MaterialCardView>
`;
}

function projectNeedsSaf(project: AndroidProject): boolean {
  const hasSafAction = project.screens.some((s) =>
    s.components.some((c) => (c.actionTarget || '').startsWith('saf_'))
  );
  if (hasSafAction) return true;
  if (project.plugins.includes('media3')) return true;
  return /audio-editor|video-editor|image-editor|pdf-editor|file-manager|code-editor/.test(
    project.domainCategory || ''
  );
}

function buildScreenClassMap(project: AndroidProject): {
  byIndex: string[];
  lookup: Map<string, string>;
} {
  const used = new Set<string>(['MainActivity']);
  const byIndex: string[] = [];
  const lookup = new Map<string, string>();

  project.screens.forEach((s, idx) => {
    const baseName = toClassName(s.name, `Screen${idx + 1}`).replace(/Activity$/i, '') || `Screen${idx + 1}`;
    let className = idx === 0 ? 'MainActivity' : `${baseName}Activity`;
    if (idx > 0 && used.has(className)) {
      let suffix = idx + 1;
      while (used.has(`${className}${suffix}`)) suffix++;
      className = `${className}${suffix}`;
    }
    used.add(className);
    byIndex.push(className);
    lookup.set(s.name.toLowerCase(), className);
    lookup.set(s.layoutName.toLowerCase(), className);
    lookup.set(className.toLowerCase(), className);
    lookup.set(baseName.toLowerCase(), className);
  });

  return { byIndex, lookup };
}

function generateTempAttachmentManagerKt(pkg: string): string {
  return `package ${pkg}.storage

import android.content.Context
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.Collections
import java.util.UUID

data class TempClearOutcome(
    val cleared: Boolean,
    val verified: Boolean,
    val remainingCount: Int,
    val attempts: Int,
    val message: String,
    val error: String? = null
)

/**
 * Mandatory Temporary Attachment Auto-Deletion Policy Manager.
 * - Stores bug-report screenshots, images, logs, documents, and thumbnails
 *   exclusively inside a session-specific directory under app cacheDir.
 * - Never writes temporary attachments to Downloads, Gallery, or project storage.
 * - Protects active sessions during launch crash-recovery sweeps.
 * - Verifies complete removal with retry on session end and returns honest status.
 */
object TempAttachmentManager {

    const val CONFIRMATION_MESSAGE = "Temporary screenshots and attachments have been cleared."
    const val DEFAULT_FALLBACK_TTL_MS: Long = 6L * 60L * 60L * 1000L // 6 hours
    private const val ROOT_DIR_NAME = "ai-temp-sessions"
    private const val CLEANUP_MARKER = ".cleanup-pending"
    private const val META_FILE = "session.meta"
    private val SAFE_ID = Regex("^[a-zA-Z0-9_-]{8,64}$")
    private val activeSessions: MutableSet<String> = Collections.synchronizedSet(mutableSetOf())

    fun createSessionId(prefix: String = "bug"): String {
        val clean = prefix.replace(Regex("[^a-zA-Z0-9_-]"), "").take(12).ifEmpty { "bug" }
        return "\${clean}_\${UUID.randomUUID().toString().replace("-", "").take(16)}"
    }

    fun rootDir(context: Context): File = File(context.cacheDir, ROOT_DIR_NAME)

    fun startSession(baseRoot: File, sessionId: String, ttlMs: Long = DEFAULT_FALLBACK_TTL_MS): File {
        require(SAFE_ID.matches(sessionId)) { "Invalid temporary session ID." }
        val sessionDir = safeChild(baseRoot, sessionId)
        File(sessionDir, "files").mkdirs()
        File(sessionDir, "thumbs").mkdirs()
        val safeTtl = ttlMs.coerceIn(60_000L, 86_400_000L)
        val now = System.currentTimeMillis()
        File(sessionDir, META_FILE).writeText(
            "state=active\\ncreatedAt=$now\\nlastActivityAt=$now\\nttlMs=$safeTtl\\n",
            StandardCharsets.UTF_8
        )
        activeSessions.add(sessionId)
        return sessionDir
    }

    fun startSession(context: Context, sessionId: String, ttlMs: Long = DEFAULT_FALLBACK_TTL_MS): File =
        startSession(rootDir(context), sessionId, ttlMs)

    fun writeAttachment(
        baseRoot: File,
        sessionId: String,
        fileName: String,
        bytes: ByteArray,
        isThumbnail: Boolean = false
    ): File {
        require(SAFE_ID.matches(sessionId)) { "Invalid temporary session ID." }
        val sessionDir = safeChild(baseRoot, sessionId)
        if (!sessionDir.exists()) startSession(baseRoot, sessionId)
        val subDir = File(sessionDir, if (isThumbnail) "thumbs" else "files")
        subDir.mkdirs()
        val safeName = File(fileName).name.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(80).ifEmpty { "attachment.bin" }
        val target = safeChild(subDir, "\${System.currentTimeMillis()}-\$safeName")
        target.writeBytes(bytes)
        touchMeta(sessionDir, "active")
        activeSessions.add(sessionId)
        return target
    }

    fun markSessionForCleanup(baseRoot: File, sessionId: String) {
        if (!SAFE_ID.matches(sessionId)) return
        activeSessions.remove(sessionId)
        val sessionDir = safeChildOrNull(baseRoot, sessionId) ?: return
        if (!sessionDir.exists()) return
        touchMeta(sessionDir, "marked_for_cleanup")
        runCatching { File(sessionDir, CLEANUP_MARKER).createNewFile() }
    }

    fun markSessionForCleanup(context: Context, sessionId: String) =
        markSessionForCleanup(rootDir(context), sessionId)

    fun clearSessionAndVerify(baseRoot: File, sessionId: String, maxAttempts: Int = 3): TempClearOutcome {
        if (!SAFE_ID.matches(sessionId)) {
            return TempClearOutcome(false, false, 0, 0, "Invalid temporary session ID.", "Invalid session ID")
        }
        activeSessions.remove(sessionId)
        val sessionDir = safeChildOrNull(baseRoot, sessionId)
            ?: return TempClearOutcome(false, false, 0, 0, "Unsafe temporary session path.", "Path rejected")
        if (!sessionDir.exists()) {
            return TempClearOutcome(true, true, 0, 1, CONFIRMATION_MESSAGE)
        }
        var lastError: String? = null
        var attempts = 0
        for (i in 1..maxAttempts.coerceAtLeast(1)) {
            attempts = i
            deleteRecursive(sessionDir)
            if (!sessionDir.exists()) {
                return TempClearOutcome(true, true, 0, attempts, CONFIRMATION_MESSAGE)
            }
            lastError = "Temporary files remained after cleanup attempt \$i."
        }
        val remaining = countRecursive(sessionDir).coerceAtLeast(1)
        return TempClearOutcome(
            cleared = false,
            verified = false,
            remainingCount = remaining,
            attempts = attempts,
            message = "Failed to clear all temporary attachments (\$remaining remaining).",
            error = lastError
        )
    }

    fun clearSessionAndVerify(context: Context, sessionId: String): TempClearOutcome =
        clearSessionAndVerify(rootDir(context), sessionId)

    fun sweepExpiredSessions(
        baseRoot: File,
        nowMs: Long = System.currentTimeMillis(),
        defaultTtlMs: Long = DEFAULT_FALLBACK_TTL_MS
    ): Int {
        if (!baseRoot.exists()) return 0
        val children = baseRoot.listFiles() ?: return 0
        var removed = 0
        for (dir in children) {
            if (!dir.isDirectory) continue
            val sid = dir.name
            if (activeSessions.contains(sid)) continue
            val meta = readMeta(dir)
            val state = meta["state"] ?: "marked_for_cleanup"
            val lastActivity = meta["lastActivityAt"]?.toLongOrNull() ?: dir.lastModified()
            val ttl = (meta["ttlMs"]?.toLongOrNull() ?: defaultTtlMs).coerceIn(60_000L, 86_400_000L)
            val marked = state == "marked_for_cleanup" || File(dir, CLEANUP_MARKER).exists()
            val expired = (nowMs - lastActivity) >= ttl
            if (!marked && !expired && state == "active") continue
            deleteRecursive(dir)
            if (!dir.exists()) removed++
        }
        return removed
    }

    fun sweepExpiredSessions(context: Context, defaultTtlMs: Long = DEFAULT_FALLBACK_TTL_MS): Int =
        sweepExpiredSessions(rootDir(context), System.currentTimeMillis(), defaultTtlMs)

    private fun safeChild(base: File, name: String): File {
        val candidate = File(base, name)
        val basePath = base.canonicalPath
        val candPath = candidate.canonicalPath
        require(candPath.startsWith(basePath + File.separator)) { "Unsafe path rejected." }
        return candidate
    }

    private fun safeChildOrNull(base: File, name: String): File? =
        runCatching { safeChild(base, name) }.getOrNull()

    private fun touchMeta(sessionDir: File, newState: String) {
        val existing = readMeta(sessionDir)
        val created = existing["createdAt"]?.toLongOrNull() ?: System.currentTimeMillis()
        val ttl = existing["ttlMs"]?.toLongOrNull() ?: DEFAULT_FALLBACK_TTL_MS
        val now = System.currentTimeMillis()
        runCatching {
            File(sessionDir, META_FILE).writeText(
                "state=\$newState\\ncreatedAt=\$created\\nlastActivityAt=\$now\\nttlMs=\$ttl\\n",
                StandardCharsets.UTF_8
            )
        }
    }

    private fun readMeta(sessionDir: File): Map<String, String> {
        val f = File(sessionDir, META_FILE)
        if (!f.exists()) return emptyMap()
        return runCatching {
            f.readLines(StandardCharsets.UTF_8)
                .mapNotNull { line ->
                    val idx = line.indexOf('=')
                    if (idx > 0) line.substring(0, idx) to line.substring(idx + 1) else null
                }
                .toMap()
        }.getOrDefault(emptyMap())
    }

    private fun deleteRecursive(target: File): Boolean {
        if (!target.exists()) return true
        if (target.isDirectory) {
            target.listFiles()?.forEach { deleteRecursive(it) }
        }
        return target.delete() || !target.exists()
    }

    private fun countRecursive(target: File): Int {
        if (!target.exists()) return 0
        if (!target.isDirectory) return 1
        return target.listFiles()?.sumOf { if (it.isDirectory) 1 + countRecursive(it) else 1 } ?: 0
    }
}
`;
}

function generateTempAttachmentManagerJava(pkg: string): string {
  return `package ${pkg}.storage;

import android.content.Context;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileReader;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Mandatory Temporary Attachment Auto-Deletion Policy Manager.
 * Stores session-scoped attachments strictly inside cacheDir/ai-temp-sessions/<sessionId>/,
 * protects active sessions, retries & verifies deletion, and sweeps abandoned sessions on launch.
 */
public final class TempAttachmentManager {

    public static final String CONFIRMATION_MESSAGE = "Temporary screenshots and attachments have been cleared.";
    public static final long DEFAULT_FALLBACK_TTL_MS = 6L * 60L * 60L * 1000L;
    private static final String ROOT_DIR_NAME = "ai-temp-sessions";
    private static final String CLEANUP_MARKER = ".cleanup-pending";
    private static final String META_FILE = "session.meta";
    private static final Pattern SAFE_ID = Pattern.compile("^[a-zA-Z0-9_-]{8,64}$");
    private static final Set<String> ACTIVE_SESSIONS = Collections.synchronizedSet(new HashSet<>());

    private TempAttachmentManager() {}

    public static String createSessionId(String prefix) {
        String clean = (prefix == null ? "bug" : prefix).replaceAll("[^a-zA-Z0-9_-]", "");
        if (clean.length() > 12) clean = clean.substring(0, 12);
        if (clean.isEmpty()) clean = "bug";
        return clean + "_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
    }

    public static File rootDir(Context context) {
        return new File(context.getCacheDir(), ROOT_DIR_NAME);
    }

    public static File startSession(Context context, String sessionId) {
        if (!SAFE_ID.matcher(sessionId).matches()) {
            throw new IllegalArgumentException("Invalid temporary session ID.");
        }
        File dir = new File(rootDir(context), sessionId);
        new File(dir, "files").mkdirs();
        new File(dir, "thumbs").mkdirs();
        writeMeta(dir, "active", System.currentTimeMillis(), DEFAULT_FALLBACK_TTL_MS);
        ACTIVE_SESSIONS.add(sessionId);
        return dir;
    }

    public static void markSessionForCleanup(Context context, String sessionId) {
        if (sessionId == null || !SAFE_ID.matcher(sessionId).matches()) return;
        ACTIVE_SESSIONS.remove(sessionId);
        File dir = new File(rootDir(context), sessionId);
        if (!dir.exists()) return;
        writeMeta(dir, "marked_for_cleanup", System.currentTimeMillis(), DEFAULT_FALLBACK_TTL_MS);
        try {
            new File(dir, CLEANUP_MARKER).createNewFile();
        } catch (Exception ignored) {
            // Next launch TTL sweep catches abandoned sessions
        }
    }

    public static boolean clearSessionAndVerify(Context context, String sessionId) {
        if (sessionId == null || !SAFE_ID.matcher(sessionId).matches()) return false;
        ACTIVE_SESSIONS.remove(sessionId);
        File dir = new File(rootDir(context), sessionId);
        if (!dir.exists()) return true;
        for (int attempt = 0; attempt < 3; attempt++) {
            deleteRecursive(dir);
            if (!dir.exists()) return true;
        }
        return !dir.exists();
    }

    public static int sweepExpiredSessions(Context context) {
        File root = rootDir(context);
        if (!root.exists()) return 0;
        File[] children = root.listFiles();
        if (children == null) return 0;
        long now = System.currentTimeMillis();
        int removed = 0;
        for (File dir : children) {
            if (!dir.isDirectory() || ACTIVE_SESSIONS.contains(dir.getName())) continue;
            String state = readMetaValue(dir, "state", "marked_for_cleanup");
            long lastActivity = parseLongSafe(readMetaValue(dir, "lastActivityAt", String.valueOf(dir.lastModified())), dir.lastModified());
            long ttl = parseLongSafe(readMetaValue(dir, "ttlMs", String.valueOf(DEFAULT_FALLBACK_TTL_MS)), DEFAULT_FALLBACK_TTL_MS);
            boolean marked = "marked_for_cleanup".equals(state) || new File(dir, CLEANUP_MARKER).exists();
            boolean expired = (now - lastActivity) >= ttl;
            if (!marked && !expired && "active".equals(state)) continue;
            deleteRecursive(dir);
            if (!dir.exists()) removed++;
        }
        return removed;
    }

    private static void writeMeta(File dir, String state, long ts, long ttl) {
        String content = "state=" + state + "\\ncreatedAt=" + ts + "\\nlastActivityAt=" + ts + "\\nttlMs=" + ttl + "\\n";
        try (FileOutputStream fos = new FileOutputStream(new File(dir, META_FILE))) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            // Non-fatal
        }
    }

    private static String readMetaValue(File dir, String key, String fallback) {
        File meta = new File(dir, META_FILE);
        if (!meta.exists()) return fallback;
        try (BufferedReader br = new BufferedReader(new FileReader(meta))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.startsWith(key + "=")) return line.substring(key.length() + 1);
            }
        } catch (Exception ignored) {
            // Fallback
        }
        return fallback;
    }

    private static long parseLongSafe(String raw, long fallback) {
        try {
            return Long.parseLong(raw.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursive(child);
            }
        }
        target.delete();
    }
}
`;
}

function generateSafStorageManagerKt(pkg: string): string {
  return `package ${pkg}.storage

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import java.io.IOException

data class SelectedFileInfo(
    val uri: Uri,
    val displayName: String,
    val sizeBytes: Long,
    val mimeType: String
)

object SafStorageManager {

    private const val COPY_BUFFER_BYTES = 64 * 1024

    fun persistReadPermission(context: Context, uri: Uri) {
        try {
            context.contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
        } catch (_: SecurityException) {
            // Provider may only grant temporary access for this session
        }
    }

    fun persistReadWritePermission(context: Context, uri: Uri) {
        try {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            context.contentResolver.takePersistableUriPermission(uri, flags)
        } catch (_: SecurityException) {
            persistReadPermission(context, uri)
        }
    }

    fun readFileInfo(context: Context, uri: Uri): SelectedFileInfo {
        val resolver = context.contentResolver
        var displayName = uri.lastPathSegment ?: "selected_file"
        var sizeBytes = 0L

        resolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
            null,
            null,
            null
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                    displayName = cursor.getString(nameIdx)
                }
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                    sizeBytes = cursor.getLong(sizeIdx)
                }
            }
        }

        val mime = resolver.getType(uri) ?: "application/octet-stream"
        return SelectedFileInfo(uri, displayName, sizeBytes, mime)
    }

    fun copyUriSafely(context: Context, sourceUri: Uri, targetUri: Uri): Result<Long> {
        return try {
            val resolver = context.contentResolver
            var totalBytes = 0L
            resolver.openInputStream(sourceUri)?.use { input ->
                resolver.openOutputStream(targetUri)?.use { output ->
                    val buffer = ByteArray(COPY_BUFFER_BYTES)
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        output.write(buffer, 0, read)
                        totalBytes += read
                    }
                    output.flush()
                } ?: return Result.failure(IOException("Unable to open output destination."))
            } ?: return Result.failure(IOException("Unable to read selected source file."))
            Result.success(totalBytes)
        } catch (err: Exception) {
            Result.failure(err)
        }
    }

    fun formatFileSize(bytes: Long): String {
        if (bytes <= 0L) return "Unknown size"
        val kb = bytes / 1024.0
        val mb = kb / 1024.0
        return when {
            mb >= 1.0 -> String.format("%.2f MB", mb)
            kb >= 1.0 -> String.format("%.1f KB", kb)
            else -> "$bytes B"
        }
    }
}
`;
}

function generatePermissionHelperKt(pkg: string): string {
  return `package ${pkg}.permissions

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.google.android.material.dialog.MaterialAlertDialogBuilder

object PermissionHelper {

    fun audioReadPermissions(): Array<String> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            arrayOf(Manifest.permission.READ_MEDIA_AUDIO)
        } else {
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
    }

    fun notificationPermissionOrEmpty(): Array<String> {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            arrayOf(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            emptyArray()
        }
    }

    fun missingPermissions(context: Context, perms: Array<String>): Array<String> {
        return perms.filter {
            ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED
        }.toTypedArray()
    }

    fun showRationaleDialog(
        context: Context,
        title: String,
        message: String,
        onContinue: () -> Unit
    ) {
        MaterialAlertDialogBuilder(context)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton("Allow") { _, _ -> onContinue() }
            .setNegativeButton("Not Now", null)
            .show()
    }
}
`;
}

function generateAudioPlaybackHelperKt(pkg: string): string {
  return `package ${pkg}.media

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer

class AudioPlaybackHelper(context: Context) {

    private val player: ExoPlayer = ExoPlayer.Builder(context.applicationContext).build()
    private val prefs = context.applicationContext.getSharedPreferences("nice_app_audio_effects", Context.MODE_PRIVATE)
    private val handler = Handler(Looper.getMainLooper())
    private var stopRunnable: Runnable? = null
    private var loadedUri: Uri? = null

    init {
        val savedGain = prefs.getFloat("volume_gain", 1.0f).coerceIn(0f, 1f)
        player.volume = savedGain
    }

    fun playUri(uri: Uri) {
        cancelRangeTimer()
        if (loadedUri != uri) {
            loadedUri = uri
            player.setMediaItem(MediaItem.fromUri(uri))
            player.prepare()
        } else if (player.playbackState == androidx.media3.common.Player.STATE_IDLE ||
            player.playbackState == androidx.media3.common.Player.STATE_ENDED
        ) {
            player.setMediaItem(MediaItem.fromUri(uri))
            player.prepare()
            player.seekTo(0L)
        }
        player.volume = prefs.getFloat("volume_gain", player.volume).coerceIn(0f, 1f)
        player.play()
    }

    fun previewRange(uri: Uri, startMs: Long, endMs: Long) {
        cancelRangeTimer()
        val safeStart = startMs.coerceAtLeast(0L)
        loadedUri = uri
        player.setMediaItem(MediaItem.fromUri(uri))
        player.prepare()
        player.seekTo(safeStart)
        player.volume = prefs.getFloat("volume_gain", player.volume).coerceIn(0f, 1f)
        player.play()

        if (endMs > safeStart) {
            val durationMs = endMs - safeStart
            val runnable = Runnable { player.pause() }
            stopRunnable = runnable
            handler.postDelayed(runnable, durationMs)
        }
    }

    fun pause() {
        cancelRangeTimer()
        player.pause()
    }

    fun stop() {
        cancelRangeTimer()
        player.stop()
        player.seekTo(0L)
    }

    fun seekTo(ms: Long) {
        player.seekTo(ms.coerceAtLeast(0L))
    }

    fun seekTo(uri: Uri, ms: Long) {
        val target = ms.coerceAtLeast(0L)
        if (loadedUri != uri) {
            loadedUri = uri
            player.setMediaItem(MediaItem.fromUri(uri))
            player.prepare()
        }
        player.seekTo(target)
    }

    fun setVolume(volume: Float) {
        val clamped = volume.coerceIn(0f, 1f)
        player.volume = clamped
    }

    fun getVolume(): Float = player.volume

    fun isPlaying(): Boolean = player.isPlaying

    fun currentPositionMs(): Long = player.currentPosition.coerceAtLeast(0L)

    fun durationMs(): Long = player.duration.coerceAtLeast(0L)

    fun release() {
        cancelRangeTimer()
        player.release()
    }

    private fun cancelRangeTimer() {
        stopRunnable?.let { handler.removeCallbacks(it) }
        stopRunnable = null
    }

    companion object {
        fun parseTimeMs(raw: String): Long? {
            val text = raw.trim()
            if (text.isEmpty()) return null
            if (text.contains(":")) {
                val parts = text.split(":")
                if (parts.size == 2) {
                    val mins = parts[0].toLongOrNull() ?: return null
                    val secs = parts[1].toLongOrNull() ?: return null
                    if (mins < 0 || secs < 0 || secs >= 60) return null
                    return (mins * 60L + secs) * 1000L
                }
                return null
            }
            val numeric = text.toLongOrNull() ?: return null
            return if (numeric >= 0L) numeric else null
        }

        fun formatDurationMs(ms: Long): String {
            val totalSec = (ms.coerceAtLeast(0L)) / 1000L
            val mins = totalSec / 60L
            val secs = totalSec % 60L
            return String.format("%02d:%02d", mins, secs)
        }

        fun isValidRange(startMs: Long, endMs: Long): Boolean {
            return startMs >= 0L && endMs > startMs
        }
    }
}
`;
}

function generatePlaybackServiceKt(pkg: string): string {
  return `package ${pkg}.service

import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

class PlaybackService : MediaSessionService() {

    private var mediaSession: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val player = ExoPlayer.Builder(this).build()
        mediaSession = MediaSession.Builder(this, player).build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onDestroy() {
        mediaSession?.run {
            player.release()
            release()
            mediaSession = null
        }
        super.onDestroy()
    }
}
`;
}

function generateLocalHistoryStoreKt(pkg: string): string {
  return `package ${pkg}.storage

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class HistoryEntry(
    val id: Long,
    val title: String,
    val operation: String,
    val uriString: String,
    val sizeBytes: Long,
    val timestampMs: Long
)

object LocalHistoryStore {

    private const val PREFS_NAME = "nice_app_export_history"
    private const val KEY_ENTRIES = "entries_json"
    private const val MAX_ENTRIES = 50

    fun record(
        context: Context,
        title: String,
        operation: String,
        uriString: String,
        sizeBytes: Long
    ) {
        val existing = getAll(context).toMutableList()
        existing.add(
            0,
            HistoryEntry(
                id = System.currentTimeMillis(),
                title = title,
                operation = operation,
                uriString = uriString,
                sizeBytes = sizeBytes,
                timestampMs = System.currentTimeMillis()
            )
        )
        val trimmed = existing.take(MAX_ENTRIES)
        val array = JSONArray()
        for (item in trimmed) {
            val obj = JSONObject()
                .put("id", item.id)
                .put("title", item.title)
                .put("operation", item.operation)
                .put("uriString", item.uriString)
                .put("sizeBytes", item.sizeBytes)
                .put("timestampMs", item.timestampMs)
            array.put(obj)
        }
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ENTRIES, array.toString())
            .apply()
    }

    fun getAll(context: Context): List<HistoryEntry> {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_ENTRIES, null) ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            val list = mutableListOf<HistoryEntry>()
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i) ?: continue
                list.add(
                    HistoryEntry(
                        id = obj.optLong("id", i.toLong()),
                        title = obj.optString("title", "Export"),
                        operation = obj.optString("operation", "Saved"),
                        uriString = obj.optString("uriString", ""),
                        sizeBytes = obj.optLong("sizeBytes", 0L),
                        timestampMs = obj.optLong("timestampMs", 0L)
                    )
                )
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun clear(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_ENTRIES)
            .apply()
    }
}
`;
}

function generateMediaStoreAudioScannerKt(pkg: string): string {
  return `package ${pkg}.media

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore

data class DeviceAudioFile(
    val id: Long,
    val uri: Uri,
    val displayName: String,
    val sizeBytes: Long,
    val durationMs: Long,
    val mimeType: String,
    val folderLabel: String
)

object MediaStoreAudioScanner {

    fun scanAudioFiles(context: Context, maxItems: Int = 250): List<DeviceAudioFile> {
        val results = mutableListOf<DeviceAudioFile>()
        val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
        } else {
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        }

        val projection = mutableListOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.MIME_TYPE
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            projection.add(MediaStore.Audio.Media.RELATIVE_PATH)
        }

        val selection = "\${MediaStore.Audio.Media.IS_MUSIC} != 0 OR \${MediaStore.Audio.Media.MIME_TYPE} LIKE ?"
        val selectionArgs = arrayOf("audio/%")
        val sortOrder = "\${MediaStore.Audio.Media.DATE_MODIFIED} DESC"

        return try {
            context.contentResolver.query(
                collection,
                projection.toTypedArray(),
                selection,
                selectionArgs,
                sortOrder
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
                val nameIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
                val durIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
                val mimeIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)
                val relIdx = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    cursor.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH)
                } else {
                    -1
                }

                while (cursor.moveToNext() && results.size < maxItems) {
                    val id = cursor.getLong(idIdx)
                    val name = cursor.getString(nameIdx) ?: "Audio_\$id"
                    val size = cursor.getLong(sizeIdx)
                    val duration = cursor.getLong(durIdx)
                    val mime = cursor.getString(mimeIdx) ?: "audio/mpeg"
                    val folder = if (relIdx >= 0 && !cursor.isNull(relIdx)) {
                        cursor.getString(relIdx) ?: "Storage"
                    } else {
                        "Device Storage"
                    }
                    val contentUri = ContentUris.withAppendedId(collection, id)
                    results.add(
                        DeviceAudioFile(
                            id = id,
                            uri = contentUri,
                            displayName = name,
                            sizeBytes = size,
                            durationMs = duration,
                            mimeType = mime,
                            folderLabel = folder
                        )
                    )
                }
            }
            results
        } catch (_: SecurityException) {
            emptyList()
        } catch (_: Exception) {
            emptyList()
        }
    }
}
`;
}

function generateMp3FrameProcessorKt(pkg: string): string {
  return `package ${pkg}.media

import android.content.Context
import android.net.Uri
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

data class Mp3FrameHeader(
    val mpegVersion: Int,
    val bitrateKbps: Int,
    val sampleRateHz: Int,
    val frameLengthBytes: Int,
    val durationMs: Double
)

data class TrimResult(
    val framesWritten: Long,
    val bytesWritten: Long,
    val durationMsWritten: Long
)

data class JoinResult(
    val filesMerged: Int,
    val bytesWritten: Long
)

/**
 * Pure-Kotlin streaming MPEG-1/2/2.5 Layer III frame-sync cutter & joiner.
 * Uses bounded 64-128 KB buffers so very large (500 MB+) MP3 files can be trimmed
 * and merged losslessly without loading the whole file into memory.
 */
object Mp3FrameProcessor {

    private const val STREAM_BUFFER_SIZE = 64 * 1024
    private const val FRAME_WINDOW_SIZE = 128 * 1024
    private const val ID3V1_TAG_SIZE = 128

    private val BITRATES_MPEG1_L3 = intArrayOf(
        0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0
    )
    private val BITRATES_MPEG2_L3 = intArrayOf(
        0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0
    )
    private val SAMPLE_RATES_MPEG1 = intArrayOf(44100, 48000, 32000)
    private val SAMPLE_RATES_MPEG2 = intArrayOf(22050, 24000, 16000)
    private val SAMPLE_RATES_MPEG25 = intArrayOf(11025, 12000, 8000)

    fun decodeSynchsafeInt(b0: Int, b1: Int, b2: Int, b3: Int): Int {
        return ((b0 and 0x7F) shl 21) or
            ((b1 and 0x7F) shl 14) or
            ((b2 and 0x7F) shl 7) or
            (b3 and 0x7F)
    }

    fun isSyncWord(b0: Int, b1: Int): Boolean {
        return (b0 and 0xFF) == 0xFF && (b1 and 0xE0) == 0xE0
    }

    fun parseFrameHeader(b0: Int, b1: Int, b2: Int, b3: Int): Mp3FrameHeader? {
        if (!isSyncWord(b0, b1)) return null
        val versionBits = (b1 ushr 3) and 0x03
        val layerBits = (b1 ushr 1) and 0x03
        if (versionBits == 1 || layerBits != 1) return null // Layer III only

        val bitrateIndex = (b2 ushr 4) and 0x0F
        val sampleRateIndex = (b2 ushr 2) and 0x03
        val padding = (b2 ushr 1) and 0x01
        if (bitrateIndex == 0 || bitrateIndex == 15 || sampleRateIndex == 3) return null

        val isMpeg1 = versionBits == 3
        val bitrateKbps = if (isMpeg1) {
            BITRATES_MPEG1_L3[bitrateIndex]
        } else {
            BITRATES_MPEG2_L3[bitrateIndex]
        }
        val sampleRate = when (versionBits) {
            3 -> SAMPLE_RATES_MPEG1[sampleRateIndex]
            2 -> SAMPLE_RATES_MPEG2[sampleRateIndex]
            else -> SAMPLE_RATES_MPEG25[sampleRateIndex]
        }
        if (bitrateKbps <= 0 || sampleRate <= 0) return null

        val samplesPerFrame = if (isMpeg1) 1152 else 576
        val coefficient = if (isMpeg1) 144 else 72
        val frameLength = ((coefficient * (bitrateKbps * 1000)) / sampleRate) + padding
        if (frameLength < 24 || frameLength > 2880) return null

        val durationMs = (samplesPerFrame.toDouble() * 1000.0) / sampleRate.toDouble()
        val version = when (versionBits) {
            3 -> 1
            2 -> 2
            else -> 25
        }
        // Check unused 4th byte isn't invalid reserved emphasis
        val emphasis = b3 and 0x03
        if (emphasis == 2) return null

        return Mp3FrameHeader(version, bitrateKbps, sampleRate, frameLength, durationMs)
    }

    fun trimMp3Stream(
        input: InputStream,
        output: OutputStream,
        startMs: Long,
        endMs: Long,
        onProgressBytes: (Long) -> Unit = {}
    ): TrimResult {
        val safeStart = startMs.coerceAtLeast(0L)
        val buffer = ByteArray(FRAME_WINDOW_SIZE)
        var bufPos = 0
        var bufLen = 0
        var eof = false
        var bytesScanned = 0L

        fun ensureBytes(needed: Int): Boolean {
            if (bufLen - bufPos >= needed) return true
            if (eof) return false
            val remaining = bufLen - bufPos
            if (bufPos > 0 && remaining > 0) {
                System.arraycopy(buffer, bufPos, buffer, 0, remaining)
            }
            bufPos = 0
            bufLen = remaining
            while (bufLen < needed && bufLen < buffer.size) {
                val read = input.read(buffer, bufLen, buffer.size - bufLen)
                if (read <= 0) {
                    eof = true
                    break
                }
                bufLen += read
                bytesScanned += read
                onProgressBytes(bytesScanned)
            }
            return bufLen >= needed
        }

        fun skipExact(count: Long) {
            var remaining = count
            val inBuf = (bufLen - bufPos).toLong()
            if (remaining <= inBuf) {
                bufPos += remaining.toInt()
                return
            }
            remaining -= inBuf
            bufPos = 0
            bufLen = 0
            val discard = ByteArray(minOf(STREAM_BUFFER_SIZE, 32 * 1024))
            while (remaining > 0L) {
                val toRead = minOf(remaining, discard.size.toLong()).toInt()
                val read = input.read(discard, 0, toRead)
                if (read <= 0) {
                    eof = true
                    break
                }
                remaining -= read
                bytesScanned += read
            }
        }

        // Skip leading ID3v2 tag if present
        if (ensureBytes(10) &&
            buffer[bufPos] == 'I'.code.toByte() &&
            buffer[bufPos + 1] == 'D'.code.toByte() &&
            buffer[bufPos + 2] == '3'.code.toByte()
        ) {
            val flags = buffer[bufPos + 5].toInt() and 0xFF
            val tagSize = decodeSynchsafeInt(
                buffer[bufPos + 6].toInt(),
                buffer[bufPos + 7].toInt(),
                buffer[bufPos + 8].toInt(),
                buffer[bufPos + 9].toInt()
            )
            val footerSize = if ((flags and 0x10) != 0) 10 else 0
            skipExact((10 + tagSize + footerSize).toLong())
        }

        var elapsedMs = 0.0
        var framesWritten = 0L
        var bytesWritten = 0L
        var durationWrittenMs = 0.0
        var framesValidated = 0L

        while (ensureBytes(4)) {
            val header = parseFrameHeader(
                buffer[bufPos].toInt() and 0xFF,
                buffer[bufPos + 1].toInt() and 0xFF,
                buffer[bufPos + 2].toInt() and 0xFF,
                buffer[bufPos + 3].toInt() and 0xFF
            )
            if (header == null) {
                bufPos++
                continue
            }
            if (!ensureBytes(header.frameLengthBytes)) {
                break
            }
            // For the initial sync, confirm the next header also starts with sync word
            if (framesValidated == 0L && ensureBytes(header.frameLengthBytes + 2)) {
                val nextOff = bufPos + header.frameLengthBytes
                if (!isSyncWord(buffer[nextOff].toInt() and 0xFF, buffer[nextOff + 1].toInt() and 0xFF)) {
                    bufPos++
                    continue
                }
            }
            framesValidated++

            val inRange = elapsedMs + header.durationMs > safeStart.toDouble() &&
                (endMs <= 0L || elapsedMs < endMs.toDouble())

            if (inRange) {
                output.write(buffer, bufPos, header.frameLengthBytes)
                framesWritten++
                bytesWritten += header.frameLengthBytes
                durationWrittenMs += header.durationMs
            }

            elapsedMs += header.durationMs
            bufPos += header.frameLengthBytes

            if (endMs > 0L && elapsedMs >= endMs.toDouble()) {
                break
            }
        }
        output.flush()
        return TrimResult(framesWritten, bytesWritten, durationWrittenMs.toLong())
    }

    fun joinMp3Streams(
        sources: List<() -> InputStream?>,
        output: OutputStream,
        onFileProgress: (Int, Int) -> Unit = { _, _ -> }
    ): JoinResult {
        val chunk = ByteArray(STREAM_BUFFER_SIZE)
        var bytesWritten = 0L
        var merged = 0

        sources.forEachIndexed { index, opener ->
            onFileProgress(index + 1, sources.size)
            val stream = opener() ?: return@forEachIndexed
            stream.use { input ->
                // Check and skip ID3v2 header
                val header10 = ByteArray(10)
                var headerRead = 0
                while (headerRead < 10) {
                    val r = input.read(header10, headerRead, 10 - headerRead)
                    if (r <= 0) break
                    headerRead += r
                }

                val tail = ByteArray(ID3V1_TAG_SIZE)
                var tailLen = 0

                fun writeWithTailHoldback(data: ByteArray, length: Int) {
                    if (length <= 0) return
                    val combined = ByteArray(tailLen + length)
                    if (tailLen > 0) System.arraycopy(tail, 0, combined, 0, tailLen)
                    System.arraycopy(data, 0, combined, tailLen, length)
                    val total = combined.size
                    if (total > ID3V1_TAG_SIZE) {
                        val flushCount = total - ID3V1_TAG_SIZE
                        output.write(combined, 0, flushCount)
                        bytesWritten += flushCount
                        System.arraycopy(combined, flushCount, tail, 0, ID3V1_TAG_SIZE)
                        tailLen = ID3V1_TAG_SIZE
                    } else {
                        System.arraycopy(combined, 0, tail, 0, total)
                        tailLen = total
                    }
                }

                if (headerRead == 10 &&
                    header10[0] == 'I'.code.toByte() &&
                    header10[1] == 'D'.code.toByte() &&
                    header10[2] == '3'.code.toByte()
                ) {
                    val flags = header10[5].toInt() and 0xFF
                    val tagSize = decodeSynchsafeInt(
                        header10[6].toInt(),
                        header10[7].toInt(),
                        header10[8].toInt(),
                        header10[9].toInt()
                    )
                    var toSkip = tagSize.toLong() + if ((flags and 0x10) != 0) 10L else 0L
                    while (toSkip > 0L) {
                        val r = input.read(chunk, 0, minOf(toSkip, chunk.size.toLong()).toInt())
                        if (r <= 0) break
                        toSkip -= r
                    }
                } else if (headerRead > 0) {
                    writeWithTailHoldback(header10, headerRead)
                }

                while (true) {
                    val read = input.read(chunk)
                    if (read <= 0) break
                    writeWithTailHoldback(chunk, read)
                }

                // Drop trailing ID3v1 "TAG" (128 bytes) if present
                val hasId3v1 = tailLen == ID3V1_TAG_SIZE &&
                    tail[0] == 'T'.code.toByte() &&
                    tail[1] == 'A'.code.toByte() &&
                    tail[2] == 'G'.code.toByte()
                if (!hasId3v1 && tailLen > 0) {
                    output.write(tail, 0, tailLen)
                    bytesWritten += tailLen
                }
                merged++
            }
        }
        output.flush()
        return JoinResult(merged, bytesWritten)
    }

    fun trimMp3Uri(
        context: Context,
        sourceUri: Uri,
        targetUri: Uri,
        startMs: Long,
        endMs: Long,
        onProgressBytes: (Long) -> Unit = {}
    ): Result<TrimResult> {
        return try {
            val resolver = context.contentResolver
            val input = resolver.openInputStream(sourceUri)
                ?: return Result.failure(IOException("Unable to read source MP3."))
            val output = resolver.openOutputStream(targetUri)
                ?: return Result.failure(IOException("Unable to open output destination."))
            val result = input.use { inp ->
                output.use { out ->
                    trimMp3Stream(inp, out, startMs, endMs, onProgressBytes)
                }
            }
            if (result.framesWritten == 0L) {
                Result.failure(IOException("No valid MP3 frames found in selected range. Check start/end time or verify file is MP3."))
            } else {
                Result.success(result)
            }
        } catch (err: Exception) {
            Result.failure(err)
        }
    }

    fun joinMp3Uris(
        context: Context,
        sourceUris: List<Uri>,
        targetUri: Uri,
        onFileProgress: (Int, Int) -> Unit = { _, _ -> }
    ): Result<JoinResult> {
        return try {
            if (sourceUris.size < 2) {
                return Result.failure(IOException("Select at least 2 MP3 files to join."))
            }
            val resolver = context.contentResolver
            val output = resolver.openOutputStream(targetUri)
                ?: return Result.failure(IOException("Unable to open output destination."))
            val result = output.use { out ->
                joinMp3Streams(
                    sourceUris.map { uri -> { resolver.openInputStream(uri) } },
                    out,
                    onFileProgress
                )
            }
            if (result.bytesWritten == 0L) {
                Result.failure(IOException("Merged output was empty."))
            } else {
                Result.success(result)
            }
        } catch (err: Exception) {
            Result.failure(err)
        }
    }
}
`;
}

function generateJUnitVerificationTestKt(project: AndroidProject): string {
  const pkg = project.packageName;
  const hasMedia3 = project.plugins.includes('media3');
  const hasSaf = projectNeedsSaf(project);
  const domainImports = getDomainEngineJUnitImports(project);
  const domainTests = getDomainEngineJUnitTests(project);
  return `package ${pkg}

${hasMedia3 ? `import ${pkg}.media.AudioPlaybackHelper\nimport ${pkg}.media.Mp3FrameProcessor\nimport java.io.ByteArrayInputStream\nimport java.io.ByteArrayOutputStream\n` : ''}${hasSaf ? `import ${pkg}.storage.SafStorageManager\n` : ''}import ${pkg}.storage.AppStorageHelper
import ${pkg}.storage.TempAttachmentManager
import ${pkg}.ui.EditSessionGuard
import ${pkg}.ui.ThemeContrastHelper
import ${pkg}.ui.UndoRedoHistory
import java.nio.file.Files
${domainImports.length > 0 ? `${domainImports.join('\n')}\n` : ''}import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppVerificationTest {

    @Test
    fun packageIdentifierIsValid() {
        val pkg = "${escapeKotlin(pkg)}"
        assertTrue(pkg.contains("."))
        assertFalse(pkg.contains(" "))
    }

    @Test
    fun configuredScreensArePresent() {
        val screenCount = ${project.screens.length}
        assertTrue("Expected at least one screen", screenCount >= 1)
    }
${
  hasMedia3
    ? `
    private fun buildSyntheticMp3Frames(count: Int): ByteArray {
        // MPEG-1 Layer III, 128 kbps (index 9), 44100 Hz (index 0), padding 0 -> 417 bytes/frame
        val frameSize = 417
        val out = ByteArrayOutputStream()
        repeat(count) {
            val frame = ByteArray(frameSize)
            frame[0] = 0xFF.toByte()
            frame[1] = 0xFB.toByte()
            frame[2] = 0x90.toByte()
            frame[3] = 0x00.toByte()
            out.write(frame)
        }
        return out.toByteArray()
    }

    private fun buildId3v2Header(payloadSize: Int): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf('I'.code.toByte(), 'D'.code.toByte(), '3'.code.toByte(), 3, 0, 0))
        out.write((payloadSize shr 21) and 0x7F)
        out.write((payloadSize shr 14) and 0x7F)
        out.write((payloadSize shr 7) and 0x7F)
        out.write(payloadSize and 0x7F)
        out.write(ByteArray(payloadSize))
        return out.toByteArray()
    }

    @Test
    fun timeRangeParsingWorks() {
        assertEquals(65000L, AudioPlaybackHelper.parseTimeMs("01:05"))
        assertEquals(12500L, AudioPlaybackHelper.parseTimeMs("12500"))
        assertEquals("01:05", AudioPlaybackHelper.formatDurationMs(65000L))
        assertTrue(AudioPlaybackHelper.isValidRange(1000L, 5000L))
        assertFalse(AudioPlaybackHelper.isValidRange(5000L, 5000L))
    }

    @Test
    fun mp3FrameHeaderParsingWorks() {
        val header = Mp3FrameProcessor.parseFrameHeader(0xFF, 0xFB, 0x90, 0x00)
        assertNotNull(header)
        assertEquals(1, header!!.mpegVersion)
        assertEquals(128, header.bitrateKbps)
        assertEquals(44100, header.sampleRateHz)
        assertEquals(417, header.frameLengthBytes)
    }

    @Test
    fun mp3StreamTrimSkipsId3AndTrimsByTime() {
        val inputBytes = buildId3v2Header(32) + buildSyntheticMp3Frames(20)
        val out = ByteArrayOutputStream()
        val result = Mp3FrameProcessor.trimMp3Stream(ByteArrayInputStream(inputBytes), out, 0L, 120L)
        assertTrue("Expected frames written > 0", result.framesWritten > 0L)
        assertTrue("Expected trimmed output smaller than 20 frames", result.framesWritten < 20L)
        assertEquals(result.framesWritten * 417L, out.size().toLong())
    }

    @Test
    fun mp3StreamJoinStripsTagsAndMergesTracks() {
        val tag1 = ByteArray(128).apply {
            this[0] = 'T'.code.toByte()
            this[1] = 'A'.code.toByte()
            this[2] = 'G'.code.toByte()
        }
        val track1 = buildId3v2Header(16) + buildSyntheticMp3Frames(5) + tag1
        val track2 = buildId3v2Header(16) + buildSyntheticMp3Frames(5) + tag1
        val out = ByteArrayOutputStream()
        val result = Mp3FrameProcessor.joinMp3Streams(
            listOf({ ByteArrayInputStream(track1) }, { ByteArrayInputStream(track2) }),
            out
        )
        assertEquals(2, result.filesMerged)
        assertEquals(10L * 417L, out.size().toLong())
    }
`
    : ''
}${
  hasSaf
    ? `
    @Test
    fun fileSizeFormattingWorks() {
        assertEquals("Unknown size", SafStorageManager.formatFileSize(0L))
        assertEquals("1.00 MB", SafStorageManager.formatFileSize(1024L * 1024L))
    }
`
    : ''
}    @Test
    fun tempAttachmentsAutoDeleteAndVerifyEmpty() {
        val tempRoot = Files.createTempDirectory("naf_temp_test_").toFile()
        try {
            val activeId = TempAttachmentManager.createSessionId("active")
            val staleId = TempAttachmentManager.createSessionId("stale")
            TempAttachmentManager.writeAttachment(tempRoot, activeId, "shot.png", byteArrayOf(1, 2, 3))
            TempAttachmentManager.writeAttachment(tempRoot, activeId, "thumb.png", byteArrayOf(4, 5), isThumbnail = true)
            TempAttachmentManager.writeAttachment(tempRoot, staleId, "old.log", "boom".toByteArray())
            TempAttachmentManager.markSessionForCleanup(tempRoot, staleId)

            val removed = TempAttachmentManager.sweepExpiredSessions(tempRoot)
            assertEquals(1, removed)
            assertFalse(java.io.File(tempRoot, staleId).exists())
            assertTrue("Active session must survive recovery sweep", java.io.File(tempRoot, activeId).exists())

            val outcome = TempAttachmentManager.clearSessionAndVerify(tempRoot, activeId)
            assertTrue(outcome.cleared)
            assertTrue(outcome.verified)
            assertEquals(0, outcome.remainingCount)
            assertEquals(TempAttachmentManager.CONFIRMATION_MESSAGE, outcome.message)
            assertFalse(java.io.File(tempRoot, activeId).exists())
        } finally {
            tempRoot.deleteRecursively()
        }
    }

    @Test
    fun editSessionGuardRejectsStaleTokens() {
        val guard = EditSessionGuard()
        val first = guard.beginSession()
        assertTrue(guard.isCurrent(first))
        val second = guard.beginSession()
        assertFalse("Stale IME/focus callback token must be rejected", guard.isCurrent(first))
        assertTrue(guard.isCurrent(second))
        guard.invalidate()
        assertFalse(guard.isCurrent(second))
    }

    @Test
    fun undoRedoHistoryRespectsBoundedCapacity() {
        val history = UndoRedoHistory<Int>(maxSnapshots = 3)
        history.push(1)
        history.push(2)
        history.push(3)
        history.push(4)
        assertEquals(3, history.undoCount())
        assertEquals(4, history.undo(5))
        assertEquals(5, history.redo(4))
    }

    @Test
    fun themeContrastHelperEnsuresReadableText() {
        val darkBg = 0xFF101828.toInt()
        val lightBg = 0xFFF8FAFC.toInt()
        val onDark = ThemeContrastHelper.contrastAwareTextColor(0xFF182027.toInt(), darkBg)
        val onLight = ThemeContrastHelper.contrastAwareTextColor(0xFFF1F5F9.toInt(), lightBg)
        assertTrue(ThemeContrastHelper.contrastRatio(onDark, darkBg) >= 4.5)
        assertTrue(ThemeContrastHelper.contrastRatio(onLight, lightBg) >= 4.5)
    }

    @Test
    fun appStorageHelperValidatesBookmarkKeysAndAtomicCopy() {
        val valid = AppStorageHelper.parseBookmarkEntries(setOf("2:255", "bad", "999:1", "1:1"))
        assertEquals(listOf("1:1", "2:255"), valid)

        val dir = Files.createTempDirectory("naf_atomic_test_").toFile()
        try {
            val target = java.io.File(dir, "offline.bin")
            AppStorageHelper.writeAtomically(target, "v1-data".toByteArray())
            assertEquals("v1-data", target.readText())
            AppStorageHelper.writeAtomically(target, "v2-updated".toByteArray())
            assertEquals("v2-updated", target.readText())
            assertFalse(java.io.File(dir, "offline.bin.new").exists())
        } finally {
            dir.deleteRecursively()
        }
    }
${domainTests ? `${domainTests}\n` : ''}}
`;
}


function resolveEffectiveAudioAction(
  screen: ScreenSpec,
  comp: UiComponent,
  hasMedia3: boolean,
  hasSaf: boolean
): string {
  const explicit = (comp.actionTarget || '').trim();
  if (
    [
      'saf_open_file',
      'saf_open_single_audio',
      'saf_open_multiple_audio',
      'saf_open_tree',
      'saf_create_audio',
      'saf_create_file',
      'audio_preview_range',
      'audio_play',
      'audio_pause',
      'audio_stop',
      'mp3_cut_export',
      'mp3_join_export',
      'mediastore_scan',
    ].includes(explicit)
  ) {
    return explicit;
  }

  // Never hijack explicit navigation cards/switches/share buttons or effect preset save buttons
  if (comp.actionType === 'navigate' || comp.actionType === 'share' || comp.actionType === 'toggle_theme') {
    return '';
  }
  if (comp.type === 'card' && comp.actionTarget) return '';
  if (
    comp.actionType === 'add_record' &&
    (comp.viewId === 'btnApplyEffect' || /effect|mix/.test(`${screen.name} ${screen.layoutName}`.toLowerCase()))
  ) {
    return '';
  }

  const text = `${comp.label} ${comp.viewId}`.toLowerCase();
  const sName = `${screen.name} ${screen.layoutName}`.toLowerCase();
  const isJoinScreen = /join|merge/.test(sName);
  const isCutScreen = /cut|trim|editor|split/.test(sName);
  const hasRangeInputs =
    screen.components.some((c) => /start/i.test(c.viewId) && c.type === 'input') &&
    screen.components.some((c) => /end/i.test(c.viewId) && c.type === 'input');

  if (hasMedia3) {
    if (/(scan|refresh|reload|load local|device files)/.test(text)) return 'mediastore_scan';
    if (/(add files|multiple|multi|select.*files|import.*files)/.test(text)) return 'saf_open_multiple_audio';
    if (/(folder|sd card|directory|tree)/.test(text)) return 'saf_open_tree';
    if (/(pick|select|choose|import|open|browse|add).*(mp3|audio|song|track|file)/.test(text)) {
      return isJoinScreen ? 'saf_open_multiple_audio' : 'saf_open_single_audio';
    }
    if (/(preview|listen)/.test(text)) {
      return isCutScreen || hasRangeInputs ? 'audio_preview_range' : 'audio_play';
    }
    if (/\b(play|resume)\b/.test(text)) return 'audio_play';
    if (/\bpause\b/.test(text)) return 'audio_pause';
    if (/\bstop\b/.test(text)) return 'audio_stop';
    if (/(export|save|trim|cut|join|merge)/.test(text) && (comp.type === 'button' || comp.type === 'fab')) {
      if (isJoinScreen || /(join|merge)/.test(text)) return 'mp3_join_export';
      if (isCutScreen || hasRangeInputs || /(cut|trim)/.test(text)) return 'mp3_cut_export';
      return 'saf_create_audio';
    }
  } else if (hasSaf) {
    if (/(folder|sd card|directory)/.test(text)) return 'saf_open_tree';
    if (/(pick|select|choose|import|open).*(file|pdf|image|video|doc|source)/.test(text)) return 'saf_open_file';
    if (/(export|save).*(copy|file|pdf|image|video)/.test(text) && comp.type === 'button') return 'saf_create_file';
  }

  return '';
}

function generateActivityClassKt(
  project: AndroidProject,
  screen: ScreenSpec,
  className: string,
  isMain: boolean,
  navLookup: Map<string, string>
): string {
  const pkg = project.packageName;
  const bindingClass = toBindingClass(screen.layoutName);
  const lists = screen.components.filter((c) => c.type === 'list');
  const searchInput = screen.components.find((c) => c.actionType === 'search');
  const switches = screen.components.filter((c) => c.type === 'switch');
  const tabsComp = screen.components.find((c) => c.type === 'tabs');
  const interactive = screen.components.filter(
    (c) => c.type === 'button' || c.type === 'card' || c.type === 'fab'
  );

  const hasSaf = projectNeedsSaf(project);
  const hasMedia3 = project.plugins.includes('media3');
  const hasWaveformEngine =
    hasMedia3 &&
    project.language === 'kotlin' &&
    detectRequiredDomainEngines(project).includes('waveform');
  const sMeta = `${screen.name} ${screen.layoutName}`.toLowerCase();
  const isPickerScreen = hasMedia3 && /picker|import|browse|localfile|files/.test(sMeta);
  const isJoinScreen = hasMedia3 && /join|merge/.test(sMeta);
  const isEffectsScreen = hasMedia3 && /effect|mix/.test(sMeta);
  const isHistoryScreen = hasMedia3 && (isMain || /export|recent|history/.test(sMeta));
  const hasWaveform =
    hasWaveformEngine && screen.components.some((c) => c.viewId === 'waveformCanvasSlot');
  const hasPlayerDeck =
    hasWaveformEngine && screen.components.some((c) => c.viewId === 'playbackStatusRow');
  const hasEffectsControls =
    hasMedia3 && screen.components.some((c) => c.viewId === 'inputVolumePercent');
  const hasCompareChips =
    hasMedia3 && screen.components.some((c) => c.viewId === 'compareChips');
  const hasEffectPresets =
    hasEffectsControls && screen.components.some((c) => c.viewId === 'effectPresets');

  const compKey = (c: UiComponent) => c.id || c.viewId;
  const resolvedActions = new Map<string, string>();
  for (const c of interactive) {
    const act = resolveEffectiveAudioAction(screen, c, hasMedia3, hasSaf);
    if (act) resolvedActions.set(compKey(c), act);
  }
  const hasResolved = (target: string) =>
    Array.from(resolvedActions.values()).includes(target);

  const usesSafOpenSingle = hasResolved('saf_open_file');
  const usesSafOpenSingleAudio = hasResolved('saf_open_single_audio');
  const usesSafOpenMultiAudio = hasResolved('saf_open_multiple_audio');
  const usesSafOpenTree = hasResolved('saf_open_tree');
  const usesSafCreateAudio = hasResolved('saf_create_audio');
  const usesSafCreateFile = hasResolved('saf_create_file');
  const usesMp3Cut = hasMedia3 && hasResolved('mp3_cut_export');
  const usesMp3Join = hasMedia3 && hasResolved('mp3_join_export');
  const usesMediaStoreScan = hasMedia3 && (isPickerScreen || hasResolved('mediastore_scan'));
  const usesAudioControl =
    hasMedia3 &&
    (hasWaveform ||
      hasPlayerDeck ||
      hasEffectsControls ||
      hasResolved('audio_preview_range') ||
      hasResolved('audio_play') ||
      hasResolved('audio_pause') ||
      hasResolved('audio_stop'));
  const usesPlayheadTicker = hasWaveform || hasPlayerDeck;
  const usesBackgroundExecutor = usesMp3Cut || usesMp3Join || usesMediaStoreScan || hasWaveform;
  const needsAnySafLauncher =
    hasSaf &&
    (usesSafOpenSingle ||
      usesSafOpenSingleAudio ||
      usesSafOpenMultiAudio ||
      usesSafOpenTree ||
      usesSafCreateAudio ||
      usesSafCreateFile ||
      usesMp3Cut ||
      usesMp3Join);

  const startInput = screen.components.find((c) => /start/i.test(c.viewId) && c.type === 'input');
  const endInput = screen.components.find((c) => /end/i.test(c.viewId) && c.type === 'input');
  const outputNameInput = screen.components.find((c) => /outputname/i.test(c.viewId) && c.type === 'input');
  const volumeInput = screen.components.find((c) => c.viewId === 'inputVolumePercent' && c.type === 'input');
  const fadeInInput = screen.components.find((c) => c.viewId === 'inputFadeInSec' && c.type === 'input');
  const fadeOutInput = screen.components.find((c) => c.viewId === 'inputFadeOutSec' && c.type === 'input');
  const importScreenClass = navLookup.get('activity_import') || '';

  const usesRealAudioList = lists.length > 0 && hasMedia3;
  const sampleRecords = (project.sampleItems && project.sampleItems.length > 0
    ? project.sampleItems
    : [`${project.name} Entry 1`, `${project.name} Entry 2`]
  )
    .map(
      (item, i) => `            UiRecord(${i + 1}L, "${escapeKotlin(item)}", "Saved locally")`
    )
    .join(',\n');

  let needsIntent =
    interactive.some((c) => c.actionType === 'navigate' || c.actionType === 'share') ||
    (hasMedia3 && !!importScreenClass && (usesAudioControl || usesMp3Cut || usesSafCreateAudio));
  let needsDialog = interactive.some((c) => c.actionType === 'add_record' && !resolvedActions.has(compKey(c)) && !hasEffectsControls) && lists.length > 0;
  const needsNightMode = switches.length > 0;

  const runtimePerms: string[] = [];
  if (isMain || isPickerScreen) {
    for (const pid of project.plugins) {
      const def = PLUGIN_CATALOG.find((x) => x.id === pid);
      def?.permissions.forEach((p) => {
        if (
          !p.includes('FOREGROUND_SERVICE') &&
          !p.includes('WAKE_LOCK') &&
          p !== 'android.permission.READ_MEDIA_AUDIO' &&
          p !== 'android.permission.POST_NOTIFICATIONS' &&
          !runtimePerms.includes(p)
        ) {
          runtimePerms.push(p);
        }
      });
    }
  }
  const hasPermHelperCalls =
    (isMain || isPickerScreen) &&
    (runtimePerms.length > 0 ||
      project.plugins.includes('media3') ||
      project.plugins.includes('notifications'));

  const setupLines: string[] = [];
  if (lists.length > 0) {
    const clickHandler = isPickerScreen
      ? `if (item.uriString.isNotEmpty()) {
                    val uri = Uri.parse(item.uriString)
                    MainActivity.lastSelectedFileUri = uri
                    MainActivity.lastOriginalAudioUri = uri
                    if (MainActivity.selectedAudioQueue.none { it.uri == uri }) {
                        MainActivity.selectedAudioQueue.add(SelectedQueueItem(uri, item.title, item.subtitle))
                    }
                    Snackbar.make(binding.root, "Selected: \${item.title}", Snackbar.LENGTH_SHORT).show()
                } else {
                    Snackbar.make(binding.root, item.title, Snackbar.LENGTH_SHORT).show()
                }`
      : isHistoryScreen
        ? `if (item.uriString.isNotEmpty()) {
                    val uri = Uri.parse(item.uriString)
                    lastSelectedFileUri = uri
                    Snackbar.make(binding.root, "Selected export: \${item.title}", Snackbar.LENGTH_SHORT).show()
                } else {
                    Snackbar.make(binding.root, item.title, Snackbar.LENGTH_SHORT).show()
                }`
        : hasWaveform || hasPlayerDeck
          ? `if (item.uriString.isNotEmpty()) {
                    val uri = Uri.parse(item.uriString)
                    lastSelectedFileUri = uri
                    ${hasWaveform ? 'lastWaveformUri = null\n                    loadWaveformIfReady()' : ''}
                    ${hasPlayerDeck ? 'binding.playbackTrackTitle.text = item.title\n                    audioHelper?.playUri(uri)\n                    startPlayheadTicker()' : ''}
                    Snackbar.make(binding.root, "Loaded: \${item.title}", Snackbar.LENGTH_SHORT).show()
                } else {
                    Snackbar.make(binding.root, item.title, Snackbar.LENGTH_SHORT).show()
                }`
          : `Snackbar.make(binding.root, item.title, Snackbar.LENGTH_SHORT).show()`;

    const longClickHandler = isJoinScreen
      ? `if (item.uriString.isNotEmpty()) {
                    MainActivity.selectedAudioQueue.removeAll { it.uri.toString() == item.uriString }
                    adapter?.removeItem(item)
                    Snackbar.make(binding.root, "Removed: \${item.title}", Snackbar.LENGTH_SHORT).show()
                }`
      : `Snackbar.make(binding.root, "Selected: \${item.title}", Snackbar.LENGTH_SHORT).show()`;

    setupLines.push(`        adapter = RecordAdapter(
            onClick = { item ->
                ${clickHandler}
            },
            onLongClick = { item ->
                ${longClickHandler}
            }
        )
        binding.${toBindingField(lists[0].viewId, lists[0].id)}.layoutManager = LinearLayoutManager(this)
        binding.${toBindingField(lists[0].viewId, lists[0].id)}.adapter = adapter`);

    if (!usesRealAudioList) {
      setupLines.push(`        adapter?.submitList(listOf(
${sampleRecords}
        ))`);
    } else if (isPickerScreen) {
      setupLines.push(`        loadDeviceAudioFiles()`);
    } else if (isEffectsScreen) {
      setupLines.push(`        refreshEffectHistory()`);
    } else if (isHistoryScreen) {
      setupLines.push(`        refreshExportHistory()`);
    } else {
      setupLines.push(`        refreshJoinQueue()`);
    }

    if (searchInput) {
      setupLines.push(`        binding.${toBindingField(searchInput.viewId, searchInput.id)}.doOnTextChanged { text, _, _, _ ->
            adapter?.filter(text?.toString().orEmpty())
        }`);
    }
    if (tabsComp) {
      setupLines.push(`        binding.${toBindingField(tabsComp.viewId, tabsComp.id)}.addOnTabSelectedListener(object : com.google.android.material.tabs.TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: com.google.android.material.tabs.TabLayout.Tab?) {
                val label = tab?.text?.toString().orEmpty()
                adapter?.filter(if (label.equals("All", true)) "" else label)
            }
            override fun onTabUnselected(tab: com.google.android.material.tabs.TabLayout.Tab?) {}
            override fun onTabReselected(tab: com.google.android.material.tabs.TabLayout.Tab?) {}
        })`);
    }
  }

  if (usesAudioControl) {
    setupLines.push(`        audioHelper = AudioPlaybackHelper(this)`);
  }

  if (hasWaveform) {
    setupLines.push(`        binding.waveformCanvasSlot.onSeekRequested = { targetMs ->
            val uri = lastSelectedFileUri
            if (uri != null) {
                audioHelper?.seekTo(uri, targetMs)
                binding.waveformCanvasSlot.setPositionMs(targetMs)
            }
        }
        loadWaveformIfReady()`);
    if (startInput) {
      setupLines.push(`        binding.${toBindingField(startInput.viewId, startInput.id)}.doOnTextChanged { _, _, _, _ -> updateWaveformTrimRange() }`);
    }
    if (endInput) {
      setupLines.push(`        binding.${toBindingField(endInput.viewId, endInput.id)}.doOnTextChanged { _, _, _, _ -> updateWaveformTrimRange() }`);
    }
  }

  if (hasPlayerDeck) {
    setupLines.push(`        val fxPrefs = getSharedPreferences("nice_app_audio_effects", Context.MODE_PRIVATE)
        val initialVolPct = (fxPrefs.getFloat("volume_gain", 1.0f) * 100f).toInt().coerceIn(0, 100)
        binding.playbackVolumeBar.progress = initialVolPct
        binding.playbackVolumeLabel.text = "Volume: \${initialVolPct}%"
        binding.playbackVolumeBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                val gain = (progress / 100f).coerceIn(0f, 1f)
                binding.playbackVolumeLabel.text = "Volume: \${progress}%"
                audioHelper?.setVolume(gain)
                if (fromUser) {
                    fxPrefs.edit().putFloat("volume_gain", gain).apply()
                }
            }
            override fun onStartTrackingTouch(seekBar: SeekBar?) {}
            override fun onStopTrackingTouch(seekBar: SeekBar?) {}
        })
        binding.playbackSeekBar.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(seekBar: SeekBar?, progress: Int, fromUser: Boolean) {
                if (!fromUser) return
                val uri = lastSelectedFileUri ?: return
                val dur = audioHelper?.durationMs() ?: 0L
                if (dur > 0L) {
                    val targetMs = (progress.toLong() * dur) / 1000L
                    audioHelper?.seekTo(uri, targetMs)
                    binding.playbackPositionText.text = AudioPlaybackHelper.formatDurationMs(targetMs)
                    ${hasWaveform ? 'binding.waveformCanvasSlot.setPositionMs(targetMs)' : ''}
                }
            }
            override fun onStartTrackingTouch(seekBar: SeekBar?) {}
            override fun onStopTrackingTouch(seekBar: SeekBar?) {}
        })
        updatePlayerTrackLabel()`);
  }

  if (hasCompareChips) {
    setupLines.push(`        binding.compareChips.setOnCheckedStateChangeListener { group, checkedIds ->
            val chipId = checkedIds.firstOrNull() ?: return@setOnCheckedStateChangeListener
            val chip = group.findViewById<com.google.android.material.chip.Chip>(chipId) ?: return@setOnCheckedStateChangeListener
            val label = chip.text?.toString().orEmpty().lowercase()
            val targetUri = when {
                label.contains("original") -> lastOriginalAudioUri ?: lastSelectedFileUri
                label.contains("cut") || label.contains("join") || label.contains("edited") -> lastExportedAudioUri ?: lastSelectedFileUri
                else -> lastSelectedFileUri
            }
            if (targetUri != null) {
                lastSelectedFileUri = targetUri
                ${hasWaveform ? 'lastWaveformUri = null\n                loadWaveformIfReady()' : ''}
                ${hasPlayerDeck ? 'updatePlayerTrackLabel()' : ''}
            } else {
                Snackbar.make(binding.root, "Import or export an audio file first.", Snackbar.LENGTH_SHORT).show()
            }
        }`);
  }

  if (hasEffectsControls) {
    const volField = volumeInput ? toBindingField(volumeInput.viewId, volumeInput.id) : '';
    const fiField = fadeInInput ? toBindingField(fadeInInput.viewId, fadeInInput.id) : '';
    const foField = fadeOutInput ? toBindingField(fadeOutInput.viewId, fadeOutInput.id) : '';
    setupLines.push(`        val fxPrefs = getSharedPreferences("nice_app_audio_effects", Context.MODE_PRIVATE)
        ${volField ? `binding.${volField}.setText(fxPrefs.getInt("volume_percent", 100).toString())` : ''}
        ${fiField ? `binding.${fiField}.setText(fxPrefs.getFloat("fade_in_sec", 0f).toString())` : ''}
        ${foField ? `binding.${foField}.setText(fxPrefs.getFloat("fade_out_sec", 0f).toString())` : ''}`);
    if (hasEffectPresets) {
      setupLines.push(`        binding.effectPresets.setOnCheckedStateChangeListener { group, checkedIds ->
            val chipId = checkedIds.firstOrNull() ?: return@setOnCheckedStateChangeListener
            val chip = group.findViewById<com.google.android.material.chip.Chip>(chipId) ?: return@setOnCheckedStateChangeListener
            val label = chip.text?.toString().orEmpty().lowercase()
            when {
                label.contains("voice") -> {
                    ${volField ? `binding.${volField}.setText("140")` : ''}
                    ${fiField ? `binding.${fiField}.setText("0.5")` : ''}
                    ${foField ? `binding.${foField}.setText("0.5")` : ''}
                }
                label.contains("fade") -> {
                    ${volField ? `binding.${volField}.setText("95")` : ''}
                    ${fiField ? `binding.${fiField}.setText("2.5")` : ''}
                    ${foField ? `binding.${foField}.setText("3.0")` : ''}
                }
                label.contains("ringtone") -> {
                    ${volField ? `binding.${volField}.setText("100")` : ''}
                    ${fiField ? `binding.${fiField}.setText("0.3")` : ''}
                    ${foField ? `binding.${foField}.setText("1.5")` : ''}
                }
                else -> {
                    ${volField ? `binding.${volField}.setText("100")` : ''}
                    ${fiField ? `binding.${fiField}.setText("0.0")` : ''}
                    ${foField ? `binding.${foField}.setText("0.0")` : ''}
                }
            }
        }`);
    }
  }

  for (const sw of switches) {
    setupLines.push(`        binding.${toBindingField(sw.viewId, sw.id)}.setOnCheckedChangeListener { _, isChecked ->
            AppCompatDelegate.setDefaultNightMode(
                if (isChecked) AppCompatDelegate.MODE_NIGHT_YES else AppCompatDelegate.MODE_NIGHT_NO
            )
        }`);
  }

  for (const c of interactive) {
    const vid = toBindingField(c.viewId, c.id);
    const resolved = resolvedActions.get(compKey(c)) || '';
    const navTarget = c.actionTarget || '';

    if (c.actionType === 'navigate' && navTarget) {
      const targetClass = navLookup.get(navTarget.toLowerCase()) || '';
      if (targetClass && targetClass !== className) {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            startActivity(Intent(this, ${targetClass}::class.java))
        }`);
        continue;
      }
    }

    if (resolved === 'mediastore_scan') {
      setupLines.push(`        binding.${vid}.setOnClickListener { loadDeviceAudioFiles() }`);
      continue;
    }
    if (resolved === 'saf_open_file') {
      setupLines.push(`        binding.${vid}.setOnClickListener { openSingleFileLauncher.launch(arrayOf("*/*")) }`);
      continue;
    }
    if (resolved === 'saf_open_single_audio') {
      setupLines.push(`        binding.${vid}.setOnClickListener { openSingleAudioLauncher.launch(arrayOf("audio/*")) }`);
      continue;
    }
    if (resolved === 'saf_open_multiple_audio') {
      setupLines.push(`        binding.${vid}.setOnClickListener { openMultipleAudioLauncher.launch(arrayOf("audio/*")) }`);
      continue;
    }
    if (resolved === 'saf_open_tree') {
      setupLines.push(`        binding.${vid}.setOnClickListener { openTreeLauncher.launch(null) }`);
      continue;
    }
    if (resolved === 'mp3_cut_export') {
      const defaultName = 'cut_output.mp3';
      setupLines.push(`        binding.${vid}.setOnClickListener {
            if (lastSelectedFileUri == null) {
                Snackbar.make(binding.root, "Pick an MP3 file first before cutting.", Snackbar.LENGTH_LONG).show()
            } else {
                val suggested = ${
                  outputNameInput
                    ? `binding.${toBindingField(outputNameInput.viewId, outputNameInput.id)}.text?.toString()?.trim().takeUnless { it.isNullOrEmpty() } ?: "${defaultName}"`
                    : `"${defaultName}"`
                }
                createCutMp3Launcher.launch(suggested)
            }
        }`);
      continue;
    }
    if (resolved === 'mp3_join_export') {
      setupLines.push(`        binding.${vid}.setOnClickListener {
            if (selectedAudioQueue.size < 2) {
                Snackbar.make(binding.root, "Add at least 2 MP3 files to join.", Snackbar.LENGTH_LONG).show()
            } else {
                createJoinMp3Launcher.launch("joined_output.mp3")
            }
        }`);
      continue;
    }
    if (resolved === 'saf_create_audio') {
      const defaultName = 'exported_copy.mp3';
      setupLines.push(`        binding.${vid}.setOnClickListener {
            if (lastSelectedFileUri == null) {
                Snackbar.make(binding.root, "First pick a source audio file via SAF.", Snackbar.LENGTH_LONG).show()
            } else {
                val suggested = ${
                  outputNameInput
                    ? `binding.${toBindingField(outputNameInput.viewId, outputNameInput.id)}.text?.toString()?.trim().takeUnless { it.isNullOrEmpty() } ?: "${defaultName}"`
                    : `"${defaultName}"`
                }
                createAudioLauncher.launch(suggested)
            }
        }`);
      continue;
    }
    if (resolved === 'saf_create_file') {
      setupLines.push(`        binding.${vid}.setOnClickListener {
            if (lastSelectedFileUri == null) {
                Snackbar.make(binding.root, "First pick a source file via SAF.", Snackbar.LENGTH_LONG).show()
            } else {
                createGenericFileLauncher.launch("exported_copy")
            }
        }`);
      continue;
    }
    if (resolved === 'audio_preview_range') {
      const sExpr = startInput
        ? `AudioPlaybackHelper.parseTimeMs(binding.${toBindingField(startInput.viewId, startInput.id)}.text?.toString().orEmpty()) ?: 0L`
        : '0L';
      const eExpr = endInput
        ? `AudioPlaybackHelper.parseTimeMs(binding.${toBindingField(endInput.viewId, endInput.id)}.text?.toString().orEmpty()) ?: 0L`
        : '0L';
      setupLines.push(`        binding.${vid}.setOnClickListener {
            val uri = lastSelectedFileUri
            if (uri == null) {
                Snackbar.make(binding.root, "Select an audio file first.", Snackbar.LENGTH_LONG)${importScreenClass ? `.setAction("Import") { startActivity(Intent(this, ${importScreenClass}::class.java)) }` : ''}.show()
            } else {
                val startMs = ${sExpr}
                val endMs = ${eExpr}
                if (endMs > 0L && !AudioPlaybackHelper.isValidRange(startMs, endMs)) {
                    Snackbar.make(binding.root, "End time must be greater than start time.", Snackbar.LENGTH_SHORT).show()
                } else {
                    audioHelper?.previewRange(uri, startMs, endMs)
                    ${usesPlayheadTicker ? 'startPlayheadTicker()' : ''}
                    Snackbar.make(binding.root, "Previewing from \${AudioPlaybackHelper.formatDurationMs(startMs)}", Snackbar.LENGTH_SHORT).show()
                }
            }
        }`);
      continue;
    }
    if (resolved === 'audio_play') {
      setupLines.push(`        binding.${vid}.setOnClickListener {
            val uri = lastSelectedFileUri
            if (uri == null) {
                Snackbar.make(binding.root, "Select an audio file first.", Snackbar.LENGTH_LONG)${importScreenClass ? `.setAction("Import") { startActivity(Intent(this, ${importScreenClass}::class.java)) }` : ''}.show()
            } else {
                audioHelper?.playUri(uri)
                ${hasPlayerDeck ? 'updatePlayerTrackLabel()' : ''}
                ${usesPlayheadTicker ? 'startPlayheadTicker()' : ''}
            }
        }`);
      continue;
    }
    if (resolved === 'audio_pause') {
      setupLines.push(`        binding.${vid}.setOnClickListener {
            audioHelper?.pause()
            ${usesPlayheadTicker ? 'stopPlayheadTicker()' : ''}
        }`);
      continue;
    }
    if (resolved === 'audio_stop') {
      setupLines.push(`        binding.${vid}.setOnClickListener {
            audioHelper?.stop()
            ${usesPlayheadTicker ? 'stopPlayheadTicker()' : ''}
            ${hasWaveform ? 'binding.waveformCanvasSlot.setPositionMs(0L)' : ''}
            ${hasPlayerDeck ? 'binding.playbackSeekBar.progress = 0\n            binding.playbackPositionText.text = "00:00"' : ''}
        }`);
      continue;
    }
    if (c.actionType === 'share') {
      setupLines.push(`        binding.${vid}.setOnClickListener {
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, "${escapeKotlin(project.name)} — ${escapeKotlin(project.summary)}")
            }
            startActivity(Intent.createChooser(shareIntent, "Share ${escapeKotlin(project.name)}"))
        }`);
      continue;
    }
    if (c.actionType === 'add_record' && hasEffectsControls) {
      const volField = volumeInput ? toBindingField(volumeInput.viewId, volumeInput.id) : '';
      const fiField = fadeInInput ? toBindingField(fadeInInput.viewId, fadeInInput.id) : '';
      const foField = fadeOutInput ? toBindingField(fadeOutInput.viewId, fadeOutInput.id) : '';
      setupLines.push(`        binding.${vid}.setOnClickListener {
            val volPct = ${volField ? `binding.${volField}.text?.toString()?.trim()?.toIntOrNull()?.coerceIn(0, 200) ?: 100` : '100'}
            val fadeIn = ${fiField ? `binding.${fiField}.text?.toString()?.trim()?.toFloatOrNull()?.coerceIn(0f, 30f) ?: 0f` : '0f'}
            val fadeOut = ${foField ? `binding.${foField}.text?.toString()?.trim()?.toFloatOrNull()?.coerceIn(0f, 30f) ?: 0f` : '0f'}
            val gain = (volPct / 100f).coerceIn(0f, 1f)
            getSharedPreferences("nice_app_audio_effects", Context.MODE_PRIVATE)
                .edit()
                .putInt("volume_percent", volPct)
                .putFloat("volume_gain", gain)
                .putFloat("fade_in_sec", fadeIn)
                .putFloat("fade_out_sec", fadeOut)
                .apply()
            audioHelper?.setVolume(gain)
            val summary = "Vol \${volPct}% · Fade In \${fadeIn}s · Fade Out \${fadeOut}s"
            LocalHistoryStore.record(this, "Effect Preset", "Effect · \$summary", lastSelectedFileUri?.toString().orEmpty(), 0L)
            ${lists.length > 0 ? 'refreshEffectHistory()' : ''}
            val note = if (volPct > 100 || fadeIn > 0f || fadeOut > 0f) {
                "Saved preset. Playback gain capped at 100%; DSP fade/boost export needs FFmpegKit/Media3 Transformer."
            } else {
                "Saved & applied volume: \${volPct}%."
            }
            Snackbar.make(binding.root, note, Snackbar.LENGTH_LONG).show()
        }`);
      continue;
    }
    if (c.actionType === 'add_record' && lists.length > 0) {
      setupLines.push(`        binding.${vid}.setOnClickListener {
            val input = android.widget.EditText(this).apply { hint = "Enter title..." }
            MaterialAlertDialogBuilder(this)
                .setTitle("${escapeKotlin(c.label)}")
                .setView(input)
                .setPositiveButton("Save") { _, _ ->
                    val title = input.text?.toString()?.trim().orEmpty()
                    if (title.isNotEmpty()) {
                        adapter?.addItem(title, "Added locally")
                    }
                }
                .setNegativeButton("Cancel", null)
                .show()
        }`);
      continue;
    }
    if (c.type === 'card' && (!c.actionType || c.actionType === 'none')) {
      continue;
    }
    needsDialog = true;
    setupLines.push(`        binding.${vid}.setOnClickListener {
            MaterialAlertDialogBuilder(this)
                .setTitle("${escapeKotlin(c.label)}")
                .setMessage("${escapeKotlin(project.name)} — ${escapeKotlin(screen.description || project.summary)}")
                .setPositiveButton("Close", null)
                .setNeutralButton("Share") { _, _ ->
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, "${escapeKotlin(project.name)}: ${escapeKotlin(c.label)}")
                    }
                    startActivity(Intent.createChooser(shareIntent, "Share ${escapeKotlin(c.label)}"))
                }
                .show()
        }`);
    needsIntent = true;
  }

  if (hasPermHelperCalls) {
    const parts: string[] = [];
    if (project.plugins.includes('media3')) parts.push('*PermissionHelper.audioReadPermissions()');
    if (project.plugins.includes('notifications')) parts.push('*PermissionHelper.notificationPermissionOrEmpty()');
    for (const p of runtimePerms) parts.push(`"${p}"`);
    setupLines.push(`        val missing = PermissionHelper.missingPermissions(this, arrayOf(${parts.join(', ')}))
        if (missing.isNotEmpty()) {
            permissionLauncher.launch(missing)
        }`);
  }

  const imports = new Set<string>([
    'import android.os.Bundle',
    'import androidx.appcompat.app.AppCompatActivity',
    'import com.google.android.material.snackbar.Snackbar',
    `import ${pkg}.databinding.${bindingClass}`,
  ]);
  if (needsIntent) imports.add('import android.content.Intent');
  if (needsNightMode) imports.add('import androidx.appcompat.app.AppCompatDelegate');
  if (needsDialog) imports.add('import com.google.android.material.dialog.MaterialAlertDialogBuilder');
  if (lists.length > 0) {
    imports.add('import androidx.recyclerview.widget.LinearLayoutManager');
    imports.add(`import ${pkg}.ui.RecordAdapter`);
    imports.add(`import ${pkg}.ui.UiRecord`);
  }
  if (hasPlayerDeck || hasEffectsControls) imports.add('import android.content.Context');
  if (usesPlayheadTicker) {
    imports.add('import android.os.Handler');
    imports.add('import android.os.Looper');
  }
  if (hasPlayerDeck) imports.add('import android.widget.SeekBar');
  if ((lists.length > 0 && searchInput) || (hasWaveform && (startInput || endInput))) {
    imports.add('import androidx.core.widget.doOnTextChanged');
  }
  if (hasPermHelperCalls || needsAnySafLauncher) {
    imports.add('import androidx.activity.result.contract.ActivityResultContracts');
  }
  if (hasPermHelperCalls) imports.add(`import ${pkg}.permissions.PermissionHelper`);
  if (needsAnySafLauncher || usesAudioControl || usesRealAudioList || hasMedia3) imports.add('import android.net.Uri');
  if (needsAnySafLauncher || usesMediaStoreScan || isHistoryScreen || hasWaveform || hasPlayerDeck) imports.add(`import ${pkg}.storage.SafStorageManager`);
  if (isMain) imports.add(`import ${pkg}.storage.TempAttachmentManager`);
  if (usesAudioControl || usesMediaStoreScan) imports.add(`import ${pkg}.media.AudioPlaybackHelper`);
  if (hasWaveform) imports.add(`import ${pkg}.media.WaveformExtractor`);
  if (usesMediaStoreScan) imports.add(`import ${pkg}.media.MediaStoreAudioScanner`);
  if (usesMp3Cut || usesMp3Join) imports.add(`import ${pkg}.media.Mp3FrameProcessor`);
  if (hasMedia3 && (usesMp3Cut || usesMp3Join || usesSafCreateAudio || isHistoryScreen || isEffectsScreen || hasEffectsControls)) {
    imports.add(`import ${pkg}.storage.LocalHistoryStore`);
  }
  if (usesBackgroundExecutor) imports.add('import java.util.concurrent.Executors');

  const properties: string[] = [`    private lateinit var binding: ${bindingClass}`];
  if (lists.length > 0) properties.push('    private var adapter: RecordAdapter? = null');
  if (usesAudioControl) properties.push('    private var audioHelper: AudioPlaybackHelper? = null');
  if (hasWaveform) properties.push('    private var lastWaveformUri: Uri? = null');
  if (usesPlayheadTicker) {
    properties.push('    private val playheadHandler = Handler(Looper.getMainLooper())');
    properties.push(`    private val playheadRunnable = object : Runnable {
        override fun run() {
            val helper = audioHelper ?: return
            val pos = helper.currentPositionMs()
            val dur = helper.durationMs()
            ${hasWaveform ? 'binding.waveformCanvasSlot.setPositionMs(pos)' : ''}
            ${hasPlayerDeck ? `if (dur > 0L) {
                binding.playbackSeekBar.progress = ((pos * 1000L) / dur).toInt().coerceIn(0, 1000)
                binding.playbackDurationText.text = AudioPlaybackHelper.formatDurationMs(dur)
            }
            binding.playbackPositionText.text = AudioPlaybackHelper.formatDurationMs(pos)` : ''}
            if (helper.isPlaying()) {
                playheadHandler.postDelayed(this, 200L)
            }
        }
    }`);
  }
  if (isMain) properties.push('    private var activeTempSessionId: String? = null');
  if (usesBackgroundExecutor) properties.push('    private val workerExecutor = Executors.newSingleThreadExecutor()');

  if (hasPermHelperCalls) {
    properties.push(`
    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val denied = results.values.any { !it }
        if (denied) {
            Snackbar.make(binding.root, "Permission denied. You can still pick audio via SAF.", Snackbar.LENGTH_LONG).show()
        }${isPickerScreen ? ' else {\n            loadDeviceAudioFiles()\n        }' : ''}
    }`);
  }
  if (usesSafOpenSingle) {
    properties.push(`
    private val openSingleFileLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            SafStorageManager.persistReadPermission(this, uri)
            lastSelectedFileUri = uri
            val info = SafStorageManager.readFileInfo(this, uri)${
              lists.length > 0
                ? '\n            adapter?.addItem(info.displayName, SafStorageManager.formatFileSize(info.sizeBytes), uri.toString())'
                : ''
            }
            Snackbar.make(binding.root, "Selected: \${info.displayName}", Snackbar.LENGTH_SHORT).show()
        }
    }`);
  }
  if (usesSafOpenSingleAudio) {
    properties.push(`
    private val openSingleAudioLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            SafStorageManager.persistReadPermission(this, uri)
            lastSelectedFileUri = uri
            lastOriginalAudioUri = uri
            val info = SafStorageManager.readFileInfo(this, uri)
            val meta = "\${info.mimeType} · \${SafStorageManager.formatFileSize(info.sizeBytes)}"
            if (selectedAudioQueue.none { it.uri == uri }) {
                selectedAudioQueue.add(SelectedQueueItem(uri, info.displayName, meta))
            }${
              lists.length > 0
                ? '\n            adapter?.addItem(info.displayName, meta, uri.toString())'
                : ''
            }${hasWaveform ? '\n            lastWaveformUri = null\n            loadWaveformIfReady()' : ''}
            Snackbar.make(binding.root, "Loaded audio: \${info.displayName}", Snackbar.LENGTH_SHORT).show()
        }
    }`);
  }
  if (usesSafOpenMultiAudio) {
    properties.push(`
    private val openMultipleAudioLauncher = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        uris.forEach { uri ->
            SafStorageManager.persistReadPermission(this, uri)
            lastSelectedFileUri = uri
            val info = SafStorageManager.readFileInfo(this, uri)
            val meta = SafStorageManager.formatFileSize(info.sizeBytes)
            if (selectedAudioQueue.none { it.uri == uri }) {
                selectedAudioQueue.add(SelectedQueueItem(uri, info.displayName, meta))
            }${
              lists.length > 0 && !isJoinScreen
                ? '\n            adapter?.addItem(info.displayName, meta, uri.toString())'
                : ''
            }
        }${isJoinScreen && lists.length > 0 ? '\n        refreshJoinQueue()' : ''}${hasWaveform ? '\n        if (uris.isNotEmpty()) {\n            lastWaveformUri = null\n            loadWaveformIfReady()\n        }' : ''}
        if (uris.isNotEmpty()) {
            Snackbar.make(binding.root, "Added \${uris.size} audio file(s) to queue.", Snackbar.LENGTH_SHORT).show()
        }
    }`);
  }
  if (usesSafOpenTree) {
    properties.push(`
    private val openTreeLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocumentTree()
    ) { uri ->
        if (uri != null) {
            SafStorageManager.persistReadWritePermission(this, uri)
            lastSelectedFolderUri = uri${
              lists.length > 0
                ? '\n            adapter?.addItem("SAF Folder Granted", uri.toString(), uri.toString())'
                : ''
            }
            Snackbar.make(binding.root, "Folder access saved across restarts.", Snackbar.LENGTH_SHORT).show()
        }
    }`);
  }
  if (usesMp3Cut) {
    const sExpr = startInput
      ? `AudioPlaybackHelper.parseTimeMs(binding.${toBindingField(startInput.viewId, startInput.id)}.text?.toString().orEmpty()) ?: 0L`
      : '0L';
    const eExpr = endInput
      ? `AudioPlaybackHelper.parseTimeMs(binding.${toBindingField(endInput.viewId, endInput.id)}.text?.toString().orEmpty()) ?: 0L`
      : '0L';
    properties.push(`
    private val createCutMp3Launcher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("audio/mpeg")
    ) { targetUri ->
        val sourceUri = lastSelectedFileUri
        if (targetUri == null || sourceUri == null) return@registerForActivityResult
        val startMs = ${sExpr}
        val endMs = ${eExpr}
        if (endMs > 0L && !AudioPlaybackHelper.isValidRange(startMs, endMs)) {
            Snackbar.make(binding.root, "End time must be greater than start time.", Snackbar.LENGTH_SHORT).show()
            return@registerForActivityResult
        }
        Snackbar.make(binding.root, "Cutting MP3 frames in background...", Snackbar.LENGTH_SHORT).show()
        workerExecutor.execute {
            val result = Mp3FrameProcessor.trimMp3Uri(this, sourceUri, targetUri, startMs, endMs)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { trimmed ->
                    val outInfo = SafStorageManager.readFileInfo(this, targetUri)
                    if (outInfo.sizeBytes <= 0L) {
                        Snackbar.make(binding.root, "Cut verification failed: exported file is empty.", Snackbar.LENGTH_LONG).show()
                        return@onSuccess
                    }
                    lastSelectedFileUri = targetUri
                    lastExportedAudioUri = targetUri${hasWaveform ? '\n                    lastWaveformUri = null\n                    loadWaveformIfReady()' : ''}
                    LocalHistoryStore.record(
                        this,
                        outInfo.displayName,
                        "Cut · \${trimmed.framesWritten} frames · \${SafStorageManager.formatFileSize(trimmed.bytesWritten)}",
                        targetUri.toString(),
                        trimmed.bytesWritten
                    )${
                      lists.length > 0
                        ? '\n                    adapter?.addItem(outInfo.displayName, "Cut · ${SafStorageManager.formatFileSize(trimmed.bytesWritten)}", targetUri.toString())'
                        : ''
                    }
                    Snackbar.make(
                        binding.root,
                        "Verified cut: \${outInfo.displayName} (\${SafStorageManager.formatFileSize(trimmed.bytesWritten)})",
                        Snackbar.LENGTH_LONG
                    )${usesAudioControl ? '.setAction("Play") { audioHelper?.playUri(targetUri) }' : ''}.show()
                }.onFailure { err ->
                    Snackbar.make(binding.root, "Cut failed: \${err.message}", Snackbar.LENGTH_LONG).show()
                }
            }
        }
    }`);
  }
  if (usesMp3Join) {
    properties.push(`
    private val createJoinMp3Launcher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("audio/mpeg")
    ) { targetUri ->
        if (targetUri == null) return@registerForActivityResult
        val sources = selectedAudioQueue.map { it.uri }
        if (sources.size < 2) {
            Snackbar.make(binding.root, "Add at least 2 MP3 files to join.", Snackbar.LENGTH_SHORT).show()
            return@registerForActivityResult
        }
        Snackbar.make(binding.root, "Joining \${sources.size} MP3 files in background...", Snackbar.LENGTH_SHORT).show()
        workerExecutor.execute {
            val result = Mp3FrameProcessor.joinMp3Uris(this, sources, targetUri)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { merged ->
                    val outInfo = SafStorageManager.readFileInfo(this, targetUri)
                    if (outInfo.sizeBytes <= 0L) {
                        Snackbar.make(binding.root, "Join verification failed: exported file is empty.", Snackbar.LENGTH_LONG).show()
                        return@onSuccess
                    }
                    lastSelectedFileUri = targetUri
                    lastExportedAudioUri = targetUri${hasWaveform ? '\n                    lastWaveformUri = null\n                    loadWaveformIfReady()' : ''}
                    LocalHistoryStore.record(
                        this,
                        outInfo.displayName,
                        "Joined \${merged.filesMerged} files · \${SafStorageManager.formatFileSize(merged.bytesWritten)}",
                        targetUri.toString(),
                        merged.bytesWritten
                    )${
                      lists.length > 0
                        ? '\n                    adapter?.addItem(outInfo.displayName, "Joined · ${SafStorageManager.formatFileSize(merged.bytesWritten)}", targetUri.toString())'
                        : ''
                    }
                    Snackbar.make(
                        binding.root,
                        "Verified join: \${merged.filesMerged} files (\${SafStorageManager.formatFileSize(merged.bytesWritten)})",
                        Snackbar.LENGTH_LONG
                    )${usesAudioControl ? '.setAction("Play") { audioHelper?.playUri(targetUri) }' : ''}.show()
                }.onFailure { err ->
                    Snackbar.make(binding.root, "Join failed: \${err.message}", Snackbar.LENGTH_LONG).show()
                }
            }
        }
    }`);
  }
  if (usesSafCreateAudio) {
    properties.push(`
    private val createAudioLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("audio/mpeg")
    ) { targetUri ->
        val sourceUri = lastSelectedFileUri
        if (targetUri != null && sourceUri != null) {
            val result = SafStorageManager.copyUriSafely(this, sourceUri, targetUri)
            result.onSuccess { bytes ->
                val outInfo = SafStorageManager.readFileInfo(this, targetUri)${
                  hasMedia3
                    ? `\n                LocalHistoryStore.record(
                    this,
                    outInfo.displayName,
                    "Exported Copy · \${SafStorageManager.formatFileSize(bytes)}",
                    targetUri.toString(),
                    bytes
                )`
                    : ''
                }${
                  lists.length > 0
                    ? '\n                adapter?.addItem(outInfo.displayName, SafStorageManager.formatFileSize(bytes), targetUri.toString())'
                    : ''
                }
                Snackbar.make(binding.root, "Saved copy safely (\${SafStorageManager.formatFileSize(bytes)}). Original untouched.", Snackbar.LENGTH_LONG).show()
            }.onFailure { err ->
                Snackbar.make(binding.root, "Export failed: \${err.message}", Snackbar.LENGTH_LONG).show()
            }
        }
    }`);
  }
  if (usesSafCreateFile) {
    properties.push(`
    private val createGenericFileLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/octet-stream")
    ) { targetUri ->
        val sourceUri = lastSelectedFileUri
        if (targetUri != null && sourceUri != null) {
            val result = SafStorageManager.copyUriSafely(this, sourceUri, targetUri)
            result.onSuccess { bytes ->
                Snackbar.make(binding.root, "Saved copy (\${SafStorageManager.formatFileSize(bytes)}).", Snackbar.LENGTH_LONG).show()
            }.onFailure { err ->
                Snackbar.make(binding.root, "Save failed: \${err.message}", Snackbar.LENGTH_LONG).show()
            }
        }
    }`);
  }

  const helperMethods: string[] = [];
  if (usesMediaStoreScan && lists.length > 0) {
    helperMethods.push(`
    private fun loadDeviceAudioFiles() {
        workerExecutor.execute {
            val files = MediaStoreAudioScanner.scanAudioFiles(this)
            val rows = files.map { f ->
                UiRecord(
                    id = f.id,
                    title = f.displayName,
                    subtitle = "\${AudioPlaybackHelper.formatDurationMs(f.durationMs)} · \${SafStorageManager.formatFileSize(f.sizeBytes)} · \${f.folderLabel}",
                    uriString = f.uri.toString()
                )
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                adapter?.submitList(rows)
                if (rows.isEmpty()) {
                    Snackbar.make(binding.root, "No audio files returned. Grant audio permission or use SAF picker.", Snackbar.LENGTH_LONG).show()
                }
            }
        }
    }`);
  }
  if (!isPickerScreen && !isHistoryScreen && !isEffectsScreen && hasMedia3 && lists.length > 0) {
    helperMethods.push(`
    private fun refreshJoinQueue() {
        val rows = selectedAudioQueue.mapIndexed { idx, item ->
            UiRecord(idx.toLong() + 1L, item.name, item.meta, item.uri.toString())
        }
        adapter?.submitList(rows)
    }`);
  }
  if (isEffectsScreen && lists.length > 0) {
    helperMethods.push(`
    private fun refreshEffectHistory() {
        val rows = LocalHistoryStore.getAll(this)
            .filter { it.operation.startsWith("Effect") }
            .map { h -> UiRecord(h.id, h.title, h.operation, h.uriString) }
        adapter?.submitList(rows)
    }`);
  }
  if (isHistoryScreen && lists.length > 0) {
    helperMethods.push(`
    private fun refreshExportHistory() {
        val rows = LocalHistoryStore.getAll(this)
            .filter { !it.operation.startsWith("Effect") }
            .map { h -> UiRecord(h.id, h.title, h.operation, h.uriString) }
        adapter?.submitList(rows)
    }`);
  }
  if (hasWaveform) {
    const sExpr = startInput
      ? `AudioPlaybackHelper.parseTimeMs(binding.${toBindingField(startInput.viewId, startInput.id)}.text?.toString().orEmpty()) ?: 0L`
      : '0L';
    const eExpr = endInput
      ? `AudioPlaybackHelper.parseTimeMs(binding.${toBindingField(endInput.viewId, endInput.id)}.text?.toString().orEmpty()) ?: 0L`
      : '0L';
    const endField = endInput ? toBindingField(endInput.viewId, endInput.id) : '';
    helperMethods.push(`
    private fun updateWaveformTrimRange() {
        val startMs = ${sExpr}
        val endMs = ${eExpr}
        binding.waveformCanvasSlot.setTrimRange(startMs, endMs)
    }

    private fun loadWaveformIfReady() {
        val uri = lastSelectedFileUri ?: return
        if (lastWaveformUri == uri) return
        lastWaveformUri = uri
        binding.waveformCanvasSlotCaption.text = "Decoding PCM waveform..."
        workerExecutor.execute {
            val info = SafStorageManager.readFileInfo(this, uri)
            val (peaks, durationMs) = WaveformExtractor.extractPeaks(this, uri, 96)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                binding.waveformCanvasSlot.setWaveform(peaks, durationMs)
                ${endField ? `if (durationMs > 0L && binding.${endField}.text.isNullOrBlank()) {
                    binding.${endField}.setText(AudioPlaybackHelper.formatDurationMs(durationMs))
                }` : ''}
                updateWaveformTrimRange()
                val durLabel = if (durationMs > 0L) AudioPlaybackHelper.formatDurationMs(durationMs) else "Unknown"
                binding.waveformCanvasSlotCaption.text = "\${info.displayName} · \${durLabel} · Tap waveform to seek"
                ${hasPlayerDeck ? `if (durationMs > 0L) {
                    binding.playbackDurationText.text = AudioPlaybackHelper.formatDurationMs(durationMs)
                }` : ''}
            }
        }
    }`);
  }
  if (hasPlayerDeck) {
    helperMethods.push(`
    private fun updatePlayerTrackLabel() {
        val uri = lastSelectedFileUri
        if (uri == null) {
            binding.playbackTrackTitle.text = "No audio selected — tap Import"
            return
        }
        val info = SafStorageManager.readFileInfo(this, uri)
        binding.playbackTrackTitle.text = info.displayName
    }`);
  }
  if (usesPlayheadTicker) {
    helperMethods.push(`
    private fun startPlayheadTicker() {
        playheadHandler.removeCallbacks(playheadRunnable)
        playheadHandler.post(playheadRunnable)
    }

    private fun stopPlayheadTicker() {
        playheadHandler.removeCallbacks(playheadRunnable)
    }`);
  }

  const resumeStatements: string[] = [];
  if (isHistoryScreen && lists.length > 0) resumeStatements.push('        refreshExportHistory()');
  else if (isEffectsScreen && lists.length > 0) resumeStatements.push('        refreshEffectHistory()');
  else if (!isPickerScreen && hasMedia3 && lists.length > 0) resumeStatements.push('        refreshJoinQueue()');
  if (hasWaveform) resumeStatements.push('        loadWaveformIfReady()');
  if (hasPlayerDeck) resumeStatements.push('        updatePlayerTrackLabel()');
  if (usesPlayheadTicker) resumeStatements.push('        if (audioHelper?.isPlaying() == true) startPlayheadTicker()');

  const resumeBlockRaw =
    resumeStatements.length > 0
      ? `
    override fun onResume() {
        super.onResume()
${resumeStatements.join('\n')}
    }
`
      : '';

  const pauseBlockRaw = usesPlayheadTicker
    ? `
    override fun onPause() {
        stopPlayheadTicker()
        super.onPause()
    }
`
    : '';

  const needsCompanion = isMain && (hasSaf || usesAudioControl || hasMedia3);
  const companionBlock = needsCompanion
    ? `
    companion object {
        var lastSelectedFileUri: Uri? = null
        var lastOriginalAudioUri: Uri? = null
        var lastExportedAudioUri: Uri? = null
        var lastSelectedFolderUri: Uri? = null
        val selectedAudioQueue = mutableListOf<SelectedQueueItem>()
    }
`
    : '';
  const refPrefix = !isMain && (needsAnySafLauncher || usesAudioControl || hasMedia3) ? 'MainActivity.' : '';
  const applySharedRefs = (code: string) =>
    code
      .replace(/(?<!MainActivity\.)\blastSelectedFileUri\b/g, `${refPrefix}lastSelectedFileUri`)
      .replace(/(?<!MainActivity\.)\blastOriginalAudioUri\b/g, `${refPrefix}lastOriginalAudioUri`)
      .replace(/(?<!MainActivity\.)\blastExportedAudioUri\b/g, `${refPrefix}lastExportedAudioUri`)
      .replace(/(?<!MainActivity\.)\blastSelectedFolderUri\b/g, `${refPrefix}lastSelectedFolderUri`)
      .replace(/(?<!MainActivity\.)\bselectedAudioQueue\b/g, `${refPrefix}selectedAudioQueue`);

  const bodyCode = applySharedRefs(setupLines.join('\n\n'));
  const propCode = applySharedRefs(properties.join('\n'));
  const helpersCode = applySharedRefs(helperMethods.join('\n'));
  const resumeBlock = applySharedRefs(resumeBlockRaw);

  const destroyParts: string[] = [];
  if (usesPlayheadTicker) {
    destroyParts.push('        stopPlayheadTicker()');
  }
  if (usesAudioControl) {
    destroyParts.push('        audioHelper?.release()\n        audioHelper = null');
  }
  if (isMain) {
    destroyParts.push('        activeTempSessionId?.let { TempAttachmentManager.markSessionForCleanup(this, it) }');
  }
  if (usesBackgroundExecutor) {
    destroyParts.push('        workerExecutor.shutdownNow()');
  }
  const destroyBlock =
    destroyParts.length > 0
      ? `
    override fun onDestroy() {
${destroyParts.join('\n')}
        super.onDestroy()
    }
`
      : '';

  const queueDataClass =
    isMain && (hasSaf || hasMedia3)
      ? `data class SelectedQueueItem(val uri: Uri, val name: String, val meta: String)\n\n`
      : '';

  return `package ${pkg}

${Array.from(imports).sort().join('\n')}

${queueDataClass}class ${className} : AppCompatActivity() {

${propCode}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ${bindingClass}.inflate(layoutInflater)
        setContentView(binding.root)
${isMain ? '        TempAttachmentManager.sweepExpiredSessions(this)\n        activeTempSessionId = TempAttachmentManager.createSessionId("app")\n' : ''}
${bodyCode || '        // Views synced from Nice App Factory'}
    }${helpersCode}${resumeBlock}${pauseBlockRaw}${destroyBlock}${companionBlock}}
`;
}

function generateMainActivityJava(project: AndroidProject): string {
  const mainScreen = project.screens[0];
  const buttonListeners = (mainScreen?.components || [])
    .filter((c) => c.type === 'button' || c.type === 'fab')
    .map((c) => {
      const vid = toBindingField(c.viewId, c.id);
      if (c.actionType === 'share') {
        return `        binding.${vid}.setOnClickListener(v -> {
            Intent share = new Intent(Intent.ACTION_SEND);
            share.setType("text/plain");
            share.putExtra(Intent.EXTRA_TEXT, "${escapeKotlin(project.name)} — ${escapeKotlin(project.summary)}");
            startActivity(Intent.createChooser(share, "Share ${escapeKotlin(project.name)}"));
        });`;
      }
      return `        binding.${vid}.setOnClickListener(v ->
            new MaterialAlertDialogBuilder(this)
                .setTitle("${escapeKotlin(c.label)}")
                .setMessage("${escapeKotlin(project.summary)}")
                .setPositiveButton("OK", null)
                .show()
        );`;
    })
    .join('\n');

  const bindingClass = toBindingClass(mainScreen?.layoutName || 'activity_main');

  return `package ${project.packageName};

import android.content.Intent;
import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import ${project.packageName}.databinding.${bindingClass};
import ${project.packageName}.storage.TempAttachmentManager;

public class MainActivity extends AppCompatActivity {

    private ${bindingClass} binding;
    private String activeTempSessionId;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ${bindingClass}.inflate(getLayoutInflater());
        setContentView(binding.getRoot());
        TempAttachmentManager.sweepExpiredSessions(this);
        activeTempSessionId = TempAttachmentManager.createSessionId("app");

${buttonListeners || '        // Views synced from Nice App Factory'}
    }

    @Override
    protected void onDestroy() {
        if (activeTempSessionId != null) {
            TempAttachmentManager.markSessionForCleanup(this, activeTempSessionId);
        }
        super.onDestroy();
    }
}
`;
}

function kotlinType(col: DbColumn): string {
  return col.nullable ? `${col.type}?` : col.type;
}

function generateRoomEntityKt(pkg: string, table: DbTable): string {
  // Ensure at least one valid primary key and NEVER put autoGenerate=true on String/Boolean/Double
  const hasPk = table.columns.some((c) => c.isPrimary);
  const fields = table.columns
    .map((c, idx) => {
      const isPk = c.isPrimary || (!hasPk && idx === 0);
      const canAutoGen = isPk && (c.type === 'Int' || c.type === 'Long');
      const pk = canAutoGen
        ? '    @PrimaryKey(autoGenerate = true)\n'
        : isPk
          ? '    @PrimaryKey\n'
          : '';
      const def = canAutoGen
        ? c.type === 'Long'
          ? ' = 0L'
          : ' = 0'
        : !isPk && c.nullable
          ? ' = null'
          : '';
      const nonNullType = isPk ? c.type : kotlinType(c);
      return `${pk}    val ${safeIdentifier(c.name, 'field')}: ${nonNullType}${def}`;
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
    exportSchema = false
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

function generateManifestXml(project: AndroidProject): string {
  const perms = new Set<string>();
  for (const pid of project.plugins) {
    const def = PLUGIN_CATALOG.find((p) => p.id === pid);
    def?.permissions.forEach((perm) => perms.add(perm));
  }

  const permLinesArr = Array.from(perms).map(
    (p) => `    <uses-permission android:name="${p}" />`
  );
  // Add version-scoped legacy storage permission for Android 7–12 when media3 is enabled
  if (project.plugins.includes('media3')) {
    permLinesArr.push(
      '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />'
    );
  }
  const permLines = permLinesArr.join('\n');

  const { byIndex } = buildScreenClassMap(project);
  // Java generator emits MainActivity.java + TempAttachmentManager.java only; skip Kotlin-only classes in manifest.
  const isKotlin = project.language !== 'java';
  const extraActivities = isKotlin
    ? project.screens
        .slice(1)
        .map((_, idx) => {
          const className = byIndex[idx + 1];
          return `        <activity android:name=".${className}" android:exported="false" />`;
        })
        .join('\n')
    : '';

  const mediaService =
    isKotlin && project.plugins.includes('media3')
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
  // Preserve real imported GitHub repo files verbatim so Push File / AI patches never inject duplicate generated classes or resources.
  if (project.importedFromGithub && Object.keys(project.fileOverrides || {}).length > 0) {
    return Object.entries(project.fileOverrides || {})
      .filter(([, content]) => typeof content === 'string')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([filePath, content]) => ({
        path: filePath,
        language: inferFileLanguage(filePath),
        content,
        modified: true,
      }));
  }

  const pkgPath = toPackagePath(project.packageName);
  const enabledPlugins = PLUGIN_CATALOG.filter((p) => project.plugins.includes(p.id));
  const hasRoom = project.plugins.includes('room') && project.tables.length > 0;
  const secondaryColor = project.secondaryColor || '#334155';

  const depLines = Array.from(
    new Set([
      'implementation("androidx.core:core-ktx:1.13.1")',
      'implementation("androidx.appcompat:appcompat:1.7.0")',
      'implementation("androidx.activity:activity-ktx:1.9.3")',
      'implementation("androidx.recyclerview:recyclerview:1.3.2")',
      'implementation("com.google.android.material:material:1.12.0")',
      'implementation("androidx.constraintlayout:constraintlayout:2.1.4")',
      'testImplementation("junit:junit:4.13.2")',
      'androidTestImplementation("androidx.test.ext:junit:1.2.1")',
      'androidTestImplementation("androidx.test:runner:1.6.2")',
      'androidTestImplementation("androidx.test:core:1.6.1")',
      ...enabledPlugins
        .filter((p) => p.id !== 'room' || hasRoom)
        .flatMap((p) => p.gradleDeps),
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
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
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
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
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
  ];

  // Activities + real native helpers (SAF, Permissions, Media3)
  const { byIndex: screenClasses, lookup: navLookup } = buildScreenClassMap(project);
  if (project.language === 'java') {
    files.push({
      path: `app/src/main/java/${pkgPath}/MainActivity.java`,
      language: 'java',
      content: generateMainActivityJava(project),
    });
    files.push({
      path: `app/src/main/java/${pkgPath}/storage/TempAttachmentManager.java`,
      language: 'java',
      content: generateTempAttachmentManagerJava(project.packageName),
    });
  } else {
    project.screens.forEach((screen, idx) => {
      const className = screenClasses[idx];
      files.push({
        path: `app/src/main/java/${pkgPath}/${className}.kt`,
        language: 'kotlin',
        content: generateActivityClassKt(project, screen, className, idx === 0, navLookup),
      });
    });

    files.push({
      path: `app/src/main/java/${pkgPath}/storage/TempAttachmentManager.kt`,
      language: 'kotlin',
      content: generateTempAttachmentManagerKt(project.packageName),
    });

    files.push({
      path: `app/src/main/java/${pkgPath}/permissions/PermissionHelper.kt`,
      language: 'kotlin',
      content: generatePermissionHelperKt(project.packageName),
    });

    files.push({
      path: `app/src/main/java/${pkgPath}/security/SecureStorageHelper.kt`,
      language: 'kotlin',
      content: generateSecureStorageHelperKt(project.packageName),
    });

    files.push({
      path: `app/src/main/java/${pkgPath}/ui/EditSessionGuard.kt`,
      language: 'kotlin',
      content: generateEditSessionGuardKt(project.packageName),
    });

    files.push({
      path: `app/src/main/java/${pkgPath}/ui/ThemeContrastHelper.kt`,
      language: 'kotlin',
      content: generateThemeContrastHelperKt(project.packageName),
    });

    files.push({
      path: `app/src/main/java/${pkgPath}/storage/AppStorageHelper.kt`,
      language: 'kotlin',
      content: generateAppStorageHelperKt(project.packageName),
    });

    if (projectNeedsSaf(project)) {
      files.push({
        path: `app/src/main/java/${pkgPath}/storage/SafStorageManager.kt`,
        language: 'kotlin',
        content: generateSafStorageManagerKt(project.packageName),
      });
    }

    if (project.plugins.includes('media3')) {
      files.push({
        path: `app/src/main/java/${pkgPath}/storage/LocalHistoryStore.kt`,
        language: 'kotlin',
        content: generateLocalHistoryStoreKt(project.packageName),
      });
      files.push({
        path: `app/src/main/java/${pkgPath}/media/MediaStoreAudioScanner.kt`,
        language: 'kotlin',
        content: generateMediaStoreAudioScannerKt(project.packageName),
      });
      files.push({
        path: `app/src/main/java/${pkgPath}/media/Mp3FrameProcessor.kt`,
        language: 'kotlin',
        content: generateMp3FrameProcessorKt(project.packageName),
      });
      files.push({
        path: `app/src/main/java/${pkgPath}/media/AudioPlaybackHelper.kt`,
        language: 'kotlin',
        content: generateAudioPlaybackHelperKt(project.packageName),
      });
      files.push({
        path: `app/src/main/java/${pkgPath}/service/PlaybackService.kt`,
        language: 'kotlin',
        content: generatePlaybackServiceKt(project.packageName),
      });
    }

    // Domain-specific native Android engines (Waveform, Video, PDF, Game, Image)
    const domainFiles = generateDomainEngineFiles(project, pkgPath);
    if (domainFiles.length > 0) {
      files.push(...domainFiles);
    }

    if (project.screens.some((s) => s.components.some((c) => c.type === 'list'))) {
      files.push({
        path: `app/src/main/java/${pkgPath}/ui/RecordAdapter.kt`,
        language: 'kotlin',
        content: generateRecordAdapterKt(project.packageName),
      });
      files.push({
        path: 'app/src/main/res/layout/item_record.xml',
        language: 'xml',
        content: generateItemRecordXml(),
      });
    }

    // Real JUnit unit test suite executed in CI
    files.push({
      path: `app/src/test/java/${pkgPath}/AppVerificationTest.kt`,
      language: 'kotlin',
      content: generateJUnitVerificationTestKt(project),
    });

    // Android Instrumentation / UI smoke test (requires emulator or physical device)
    files.push({
      path: `app/src/androidTest/java/${pkgPath}/AppInstrumentationTest.kt`,
      language: 'kotlin',
      content: `package ${project.packageName}

import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import ${project.packageName}.storage.TempAttachmentManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Generated Android Instrumentation / UI smoke test.
 * Run on an attached Android device or emulator with:
 *   ./gradlew connectedDebugAndroidTest
 */
@RunWith(AndroidJUnit4::class)
class AppInstrumentationTest {

    @Test
    fun appContextPackageMatches() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        assertTrue(ctx.packageName.startsWith("${project.packageName}"))
    }

    @Test
    fun mainActivityLaunchesWithoutCrash() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertNotNull(activity)
            }
        }
    }

    @Test
    fun tempSessionAutoDeleteVerifiesEmptyDirectory() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val sessionId = TempAttachmentManager.createSessionId("inst")
        val cleared = TempAttachmentManager.clearSessionAndVerify(ctx, sessionId)
        assertEquals(true, cleared.verified)
        assertEquals(0, cleared.remainingCount)
    }

    @Test
    fun safPickerIntentResolvesOnDevice() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val openIntent = android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(android.content.Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        assertNotNull(openIntent.resolveActivity(ctx.packageManager))
    }

    @Test
    fun safCreateDocumentIntentResolvesOnDevice() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val createIntent = android.content.Intent(android.content.Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(android.content.Intent.CATEGORY_OPENABLE)
            type = "${project.plugins.includes('media3') ? 'audio/mpeg' : 'application/octet-stream'}"
        }
        assertNotNull(createIntent.resolveActivity(ctx.packageManager))
    }${
      project.plugins.includes('media3')
        ? `

    @Test
    fun audioRangeValidationWorksOnRuntime() {
        assertTrue(${project.packageName}.media.AudioPlaybackHelper.isValidRange(1000L, 5000L))
        assertEquals(false, ${project.packageName}.media.AudioPlaybackHelper.isValidRange(5000L, 1000L))
    }`
        : ''
    }
}
`,
    });
  }

  // Layout XML for every screen
  const enableWaveformView =
    project.language === 'kotlin' && detectRequiredDomainEngines(project).includes('waveform');
  for (const screen of project.screens) {
    files.push({
      path: `app/src/main/res/layout/${screen.layoutName}.xml`,
      language: 'xml',
      content: generateLayoutXml(screen, {
        packageName: project.packageName,
        enableWaveformView,
      }),
    });
  }

  // Professional Material 3 Design System Resources & Vector Icon
  files.push(
    {
      path: 'app/src/main/res/drawable/ic_add.xml',
      language: 'xml',
      content: `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M19,13H13V19H11V13H5V11H11V5H13V11H19V13Z" />
</vector>
`,
    },
    {
      path: 'app/src/main/res/values/dimens.xml',
      language: 'xml',
      content: `<resources>
    <dimen name="space_sm">8dp</dimen>
    <dimen name="space_md">16dp</dimen>
    <dimen name="space_lg">24dp</dimen>
    <dimen name="card_radius">14dp</dimen>
    <dimen name="control_radius">10dp</dimen>
    <dimen name="touch_target">48dp</dimen>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values/strings.xml',
      language: 'xml',
      content: `<resources>
    <string name="app_name">${escapeXml(project.name)}</string>
    <string name="action_save">Save</string>
    <string name="action_cancel">Cancel</string>
    <string name="action_share">Share</string>
    <string name="action_settings">Settings</string>
    <string name="dark_mode_label">Night Mode / Dark Theme</string>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values-hi/strings.xml',
      language: 'xml',
      content: `<resources>
    <string name="app_name">${escapeXml(project.name)}</string>
    <string name="action_save">सेव करें</string>
    <string name="action_cancel">रद्द करें</string>
    <string name="action_share">शेयर करें</string>
    <string name="action_settings">सेटिंग्स</string>
    <string name="dark_mode_label">नाइट मोड / डार्क थीम</string>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values-ur/strings.xml',
      language: 'xml',
      content: `<resources>
    <string name="app_name">${escapeXml(project.name)}</string>
    <string name="action_save">محفوظ کریں</string>
    <string name="action_cancel">منسوخ کریں</string>
    <string name="action_share">شیئر کریں</string>
    <string name="action_settings">ترتیبات</string>
    <string name="dark_mode_label">نائٹ موڈ / ڈارک تھیم</string>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values-ar/strings.xml',
      language: 'xml',
      content: `<resources>
    <string name="app_name">${escapeXml(project.name)}</string>
    <string name="action_save">حفظ</string>
    <string name="action_cancel">إلغاء</string>
    <string name="action_share">مشاركة</string>
    <string name="action_settings">الإعدادات</string>
    <string name="dark_mode_label">الوضع الليلي</string>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values/colors.xml',
      language: 'xml',
      content: `<resources>
    <color name="brand_primary">${project.primaryColor}</color>
    <color name="brand_secondary">${secondaryColor}</color>
    <color name="surface_bg">#F8FAFC</color>
    <color name="surface_card">#FFFFFF</color>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values-night/colors.xml',
      language: 'xml',
      content: `<resources>
    <color name="brand_primary">${project.primaryColor}</color>
    <color name="brand_secondary">${secondaryColor}</color>
    <color name="surface_bg">#0B1120</color>
    <color name="surface_card">#111827</color>
</resources>
`,
    },
    {
      path: 'app/src/main/res/values/themes.xml',
      language: 'xml',
      content: `<resources>
    <style name="Theme.NiceAppFactory" parent="Theme.Material3.DayNight.NoActionBar">
        <item name="colorPrimary">@color/brand_primary</item>
        <item name="colorSecondary">@color/brand_secondary</item>
        <item name="android:colorBackground">@color/surface_bg</item>
        <item name="colorSurface">@color/surface_card</item>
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

  // GitHub Actions workflow so pushing the exported project compiles an APK automatically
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
        uses: android-actions/setup-android@v4
        with:
          packages: 'platform-tools platforms;android-${project.targetSdk} build-tools;${project.targetSdk}.0.0'

      - name: Accept SDK licenses & configure local.properties
        run: |
          yes | sdkmanager --licenses > /dev/null || true
          SDK_DIR="\${ANDROID_HOME:-\$ANDROID_SDK_ROOT}"
          echo "sdk.dir=\${SDK_DIR}" > local.properties

      - name: Setup Gradle 8.7
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: 8.7
          validate-wrappers: false

      - name: Run Unit Tests & Build ${project.buildConfig.artifactType === 'aab' ? 'Release AAB' : project.buildConfig.artifactType === 'apk_release' ? 'Release APK' : 'Debug APK'}
        run: ${
          project.buildConfig.artifactType === 'aab'
            ? 'gradle testDebugUnitTest bundleRelease --no-daemon --stacktrace'
            : project.buildConfig.artifactType === 'apk_release'
              ? 'gradle testDebugUnitTest assembleRelease --no-daemon --stacktrace'
              : 'gradle testDebugUnitTest assembleDebug --no-daemon --stacktrace'
        }

      - name: Generate SHA-256 Verification Checksum
        run: sha256sum ${
          project.buildConfig.artifactType === 'aab'
            ? 'app/build/outputs/bundle/release/*.aab'
            : project.buildConfig.artifactType === 'apk_release'
              ? 'app/build/outputs/apk/release/*.apk'
              : 'app/build/outputs/apk/debug/app-debug.apk'
        } > artifact.sha256.txt && cat artifact.sha256.txt

      - name: Upload Build Artifact
        uses: actions/upload-artifact@v4
        with:
          name: ${project.name.replace(/[^a-zA-Z0-9-]/g, '-')}-v${project.buildConfig.versionName}-${
            project.buildConfig.artifactType === 'aab'
              ? 'release-aab'
              : project.buildConfig.artifactType === 'apk_release'
                ? 'release-apk'
                : 'debug-apk'
          }
          path: |
            ${
              project.buildConfig.artifactType === 'aab'
                ? 'app/build/outputs/bundle/release/*.aab'
                : project.buildConfig.artifactType === 'apk_release'
                  ? 'app/build/outputs/apk/release/*.apk'
                  : 'app/build/outputs/apk/debug/app-debug.apk'
            }
            artifact.sha256.txt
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
      changelogLines ||
      `## v${project.buildConfig.versionName} (build ${project.buildConfig.versionCode})\n- Generated by Nice App Factory AI Agent.\n`
    }`,
  });

  // Project README (strictly reflects actually generated Kotlin classes — zero inflated claims)
  const fileSet = new Set(files.map((f) => f.path));
  const implementedNative: string[] = [];
  if (fileSet.has(`app/src/main/java/${pkgPath}/storage/SafStorageManager.kt`)) {
    implementedNative.push('Android SAF Document/Tree picker & 64 KB chunked copy (`SafStorageManager.kt`)');
  }
  if (fileSet.has(`app/src/main/java/${pkgPath}/media/MediaStoreAudioScanner.kt`)) {
    implementedNative.push('Real device audio listing via `MediaStore.Audio.Media` (`MediaStoreAudioScanner.kt`)');
  }
  if (fileSet.has(`app/src/main/java/${pkgPath}/media/AudioPlaybackHelper.kt`)) {
    implementedNative.push('Media3 ExoPlayer playback & range preview (`AudioPlaybackHelper.kt`, `PlaybackService.kt`)');
  }
  if (fileSet.has(`app/src/main/java/${pkgPath}/media/Mp3FrameProcessor.kt`)) {
    implementedNative.push('Pure-Kotlin streaming MPEG Layer III frame-sync Cut & Join (`Mp3FrameProcessor.kt`, bounded 64–128 KB RAM)');
  }
  if (fileSet.has(`app/src/main/java/${pkgPath}/storage/LocalHistoryStore.kt`)) {
    implementedNative.push('Persistent export history stored on-device (`LocalHistoryStore.kt`) — no fake export entries');
  }
  if (fileSet.has(`app/src/main/java/${pkgPath}/permissions/PermissionHelper.kt`)) {
    implementedNative.push('Version-scoped runtime permission helper (`PermissionHelper.kt`)');
  }

  files.push({
    path: 'README.md',
    language: 'markdown',
    content: `# ${project.name} (v${project.buildConfig.versionName})

Generated by **Nice App Factory** (\`${project.packageName}\`).

## Summary
${project.summary}

## Actually Wired Native Modules
${implementedNative.map((m) => `- ${m}`).join('\n') || '- Core Material 3 UI & ViewBinding starter'}

## Requested Scope
${(project.features || []).map((f) => `- ${f}`).join('\n')}

## Enabled Plugins
${enabledPlugins.map((p) => `- **${p.name}** (${p.license})`).join('\n') || '- Core AndroidX / Material 3'}

## Important Honesty Note
- Real-device playback, SD card permissions, large-file latency, and non-MP3 transcoding (WAV/M4A/DSP fade/bitrate re-encode) are NOT certified until tested on a physical Android phone.
- See \`DELIVERY_REPORT.md\` for exact limitations and automated checks.

## Build APK on GitHub Actions
Push this folder to a GitHub repository. The included \`.github/workflows/build-android-apk.yml\` workflow runs unit tests and compiles \`${project.name.replace(/[^a-zA-Z0-9-]/g, '-')}-v${project.buildConfig.versionName}-debug-apk\` automatically.
`,
  });

  // Honest Delivery Report
  const permNotesMd =
    (project.permissionNotes || [])
      .map((p) => `- \`${p.permission}\`${p.maxApi ? ` (maxSdk ${p.maxApi})` : p.minApi ? ` (minSdk ${p.minApi})` : ''}: ${p.reason}`)
      .join('\n') || '- No special broad permissions required (uses SAF / app-private storage).';
  const limitsMd =
    (project.knownLimitations || [])
      .map((l) => `- ${l}`)
      .join('\n') || '- Verify runtime permissions, storage behavior, and UI layout on a physical Android device.';

  files.push({
    path: 'DELIVERY_REPORT.md',
    language: 'markdown',
    content: `# ${project.name} — Delivery & Quality Report

- **Package:** \`${project.packageName}\`
- **Supported Android Versions:** API ${project.minSdk}–${project.targetSdk}
- **Sections Generated:** ${project.screens.map((s) => s.name).join(', ')}

## Storage Strategy
${project.storageStrategy || 'Room SQLite local database with Android SAF support where applicable.'}

## Permissions & Rationale
${permNotesMd}

## Known Limitations (Honest Scope)
${limitsMd}

## Automated Verification Note
- CI executes \`gradle testDebugUnitTest assembleDebug --no-daemon --stacktrace\`.
- Compiling an APK does NOT verify physical SD card permissions, codec rendering, or real-device performance. Test on an Android phone before production release.
`,
  });

  const existingPaths = new Set(files.map((f) => f.path));
  const mergedFiles = files.map((file) => {
    const override = (project.fileOverrides || {})[file.path];
    if (typeof override === 'string') {
      return { ...file, content: override, modified: true };
    }
    return file;
  });

  // Include user-created custom files stored in project.fileOverrides
  for (const [customPath, customContent] of Object.entries(project.fileOverrides || {})) {
    if (!existingPaths.has(customPath) && typeof customContent === 'string') {
      mergedFiles.push({
        path: customPath,
        language: inferFileLanguage(customPath),
        content: customContent,
        modified: true,
      });
    }
  }

  return mergedFiles;
}

function inferFileLanguage(path: string): GeneratedFile['language'] {
  const lower = path.toLowerCase();
  if (lower.endsWith('.kt')) return 'kotlin';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.xml')) return 'xml';
  if (lower.endsWith('.kts') || lower.endsWith('.gradle')) return 'gradle';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.properties')) return 'properties';
  if (lower.endsWith('.pro')) return 'proguard';
  return 'markdown';
}

function generateAppStorageHelperKt(pkg: string): string {
  return `package ${pkg}.storage

import android.content.Context
import android.os.Environment
import java.io.File
import java.io.InputStream

/**
 * Storage foundation modeled on Md-Meraj-Hasan/Nice-Al-Quran & MOBILE-EXCEL:
 * - Atomic temp-file write + replace (.new -> target) so updates never corrupt files.
 * - App-scoped offline media directory via getExternalFilesDir (no MANAGE_EXTERNAL_STORAGE).
 * - Validated SharedPreferences string-set parser for bookmarks/saved keys.
 */
object AppStorageHelper {
    private const val BOOKMARK_PREFS = "app_bookmarks_prefs"
    private const val BOOKMARK_KEY = "saved_bookmarks"

    /** Returns an app-private offline media directory (fallback to filesDir when external is unavailable). */
    fun offlineMediaDir(context: Context, subDir: String = "media"): File {
        val envType = when (subDir.lowercase()) {
            "music", "audio" -> Environment.DIRECTORY_MUSIC
            "video", "movies" -> Environment.DIRECTORY_MOVIES
            else -> Environment.DIRECTORY_DOWNLOADS
        }
        val base = context.getExternalFilesDir(envType) ?: File(context.filesDir, subDir)
        if (!base.exists()) base.mkdirs()
        return base
    }

    /** Writes bytes atomically via sibling .new file and cleans up on failure. */
    fun writeAtomically(target: File, bytes: ByteArray) {
        target.parentFile?.mkdirs()
        val temp = File(target.parentFile, target.name + ".new")
        if (temp.exists()) temp.delete()
        try {
            temp.outputStream().use { out ->
                out.write(bytes)
                out.flush()
            }
            if (target.exists() && !target.delete()) {
                throw IllegalStateException("Unable to replace existing file: " + target.name)
            }
            if (!temp.renameTo(target)) {
                throw IllegalStateException("Unable to move atomic update into place: " + target.name)
            }
        } catch (err: Exception) {
            if (temp.exists()) temp.delete()
            throw err
        }
    }

    /** Copies an asset stream into app-private filesDir atomically with optional integrity verifier. */
    fun installAssetAtomically(
        assetStream: InputStream,
        target: File,
        verify: (File) -> Boolean = { it.isFile && it.length() > 0L },
    ) {
        target.parentFile?.mkdirs()
        val temp = File(target.parentFile, target.name + ".new")
        if (temp.exists()) temp.delete()
        try {
            assetStream.use { input ->
                temp.outputStream().use { output -> input.copyTo(output) }
            }
            if (!verify(temp)) {
                throw IllegalStateException("Asset validation failed for " + target.name)
            }
            if (target.exists() && !target.delete()) {
                throw IllegalStateException("Unable to replace outdated file: " + target.name)
            }
            if (!temp.renameTo(target)) {
                throw IllegalStateException("Unable to install updated file: " + target.name)
            }
        } catch (err: Exception) {
            if (temp.exists()) temp.delete()
            throw err
        }
    }

    /** Pure-JVM parser enforcing "group:item" positive bounds (mirrors Nice-Al-Quran bookmark validation). */
    fun parseBookmarkEntries(raw: Set<String>): List<String> =
        raw.mapNotNull { entry ->
            val parts = entry.split(":")
            val a = parts.getOrNull(0)?.toIntOrNull()
            val b = parts.getOrNull(1)?.toIntOrNull()
            if (a != null && b != null && a in 1..200 && b > 0) Pair(a, b) else null
        }
            .sortedWith(compareBy<Pair<Int, Int>> { it.first }.thenBy { it.second })
            .map { "${'$'}{it.first}:${'$'}{it.second}" }

    fun getBookmarks(context: Context): List<String> {
        val raw = context.getSharedPreferences(BOOKMARK_PREFS, Context.MODE_PRIVATE)
            .getStringSet(BOOKMARK_KEY, emptySet()).orEmpty()
        return parseBookmarkEntries(raw)
    }

    fun toggleBookmark(context: Context, key: String): Boolean {
        val prefs = context.getSharedPreferences(BOOKMARK_PREFS, Context.MODE_PRIVATE)
        val saved = prefs.getStringSet(BOOKMARK_KEY, emptySet()).orEmpty().toMutableSet()
        val added = if (saved.contains(key)) {
            saved.remove(key)
            false
        } else {
            saved.add(key)
            true
        }
        prefs.edit().putStringSet(BOOKMARK_KEY, saved).apply()
        return added
    }
}
`;
}

function generateEditSessionGuardKt(pkg: string): string {
  return `package ${pkg}.ui

import java.util.ArrayDeque
import java.util.concurrent.atomic.AtomicLong

/**
 * MOBILE-EXCEL v5 stability pattern:
 * Guards inline editors against stale delayed showSoftInput, focus-loss,
 * and IME-dismiss callbacks after rapid taps or predictive Back gestures.
 */
class EditSessionGuard {
    private val counter = AtomicLong(0L)
    @Volatile
    private var activeToken: Long = -1L

    fun beginSession(): Long {
        val next = counter.incrementAndGet()
        activeToken = next
        return next
    }

    fun isCurrent(token: Long): Boolean = activeToken > 0L && activeToken == token

    fun invalidate() {
        activeToken = -1L
    }
}

/**
 * Bounded Undo/Redo snapshot stack (default max 20 snapshots, modeled on MOBILE-EXCEL Phase 6).
 */
class UndoRedoHistory<T>(private val maxSnapshots: Int = 20) {
    private val undoStack = ArrayDeque<T>()
    private val redoStack = ArrayDeque<T>()

    fun push(snapshot: T) {
        if (maxSnapshots <= 0) return
        while (undoStack.size >= maxSnapshots) {
            undoStack.removeFirst()
        }
        undoStack.addLast(snapshot)
        redoStack.clear()
    }

    fun undo(current: T): T? {
        if (undoStack.isEmpty()) return null
        val prev = undoStack.removeLast()
        while (redoStack.size >= maxSnapshots) {
            redoStack.removeFirst()
        }
        redoStack.addLast(current)
        return prev
    }

    fun redo(current: T): T? {
        if (redoStack.isEmpty()) return null
        val next = redoStack.removeLast()
        while (undoStack.size >= maxSnapshots) {
            undoStack.removeFirst()
        }
        undoStack.addLast(current)
        return next
    }

    fun undoCount(): Int = undoStack.size
    fun redoCount(): Int = redoStack.size
    fun clear() {
        undoStack.clear()
        redoStack.clear()
    }
}
`;
}

function generateThemeContrastHelperKt(pkg: string): string {
  return `package ${pkg}.ui

import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * Pure-JVM theme palette & WCAG >= 4.5:1 contrast helper
 * modeled directly on Md-Meraj-Hasan/MOBILE-EXCEL.
 */
data class DayPalette(
    val name: String,
    val primaryArgb: Int,
    val paleArgb: Int,
    val inkArgb: Int,
    val softSurfaceArgb: Int,
    val borderArgb: Int,
)

object ThemeContrastHelper {
    val palettes: List<DayPalette> = listOf(
        DayPalette("Green", 0xFF115E39.toInt(), 0xFFD1FAE5.toInt(), 0xFF064E3B.toInt(), 0xFFE3F4EA.toInt(), 0xFFCCDAD1.toInt()),
        DayPalette("Ocean Blue", 0xFF1E5696.toInt(), 0xFFDBEAFE.toInt(), 0xFF1E4073.toInt(), 0xFFE6F0FF.toInt(), 0xFFBED2EE.toInt()),
        DayPalette("Royal Purple", 0xFF693796.toInt(), 0xFFEDE0FF.toInt(), 0xFF4C1D78.toInt(), 0xFFF5EDFF.toInt(), 0xFFD7C4EE.toInt()),
        DayPalette("Teal", 0xFF006969.toInt(), 0xFFCCFBF1.toInt(), 0xFF114E4E.toInt(), 0xFFE0F7F4.toInt(), 0xFFB4DED8.toInt()),
        DayPalette("Sunset Orange", 0xFFB45309.toInt(), 0xFFFFEDD5.toInt(), 0xFF7C2D12.toInt(), 0xFFFFF4E6.toInt(), 0xFFF0CDAE.toInt()),
        DayPalette("Ruby Red", 0xFF9F2337.toInt(), 0xFFFFE4E6.toInt(), 0xFF881323.toInt(), 0xFFFFEFF0.toInt(), 0xFFEFBEC4.toInt()),
        DayPalette("Rose Pink", 0xFF9D2D69.toInt(), 0xFFFCE7F3.toInt(), 0xFF831855.toInt(), 0xFFFDF2F8.toInt(), 0xFFEBC3DA.toInt()),
        DayPalette("Indigo", 0xFF433896.toInt(), 0xFFE0E7FF.toInt(), 0xFF312E81.toInt(), 0xFFEEF0FF.toInt(), 0xFFC2C7EF.toInt()),
        DayPalette("Earth Brown", 0xFF784826.toInt(), 0xFFF5E6D3.toInt(), 0xFF5C3317.toInt(), 0xFFFAF2E8.toInt(), 0xFFE1CCB4.toInt()),
        DayPalette("Slate Gray", 0xFF475569.toInt(), 0xFFE2E8F0.toInt(), 0xFF334155.toInt(), 0xFFF1F5F9.toInt(), 0xFFCBD5E1.toInt()),
        DayPalette("Charcoal", 0xFF181C24.toInt(), 0xFFEEEEEE.toInt(), 0xFF141414.toInt(), 0xFFFAFAFA.toInt(), 0xFFCDCDCD.toInt()),
    )

    private fun linearize(channel: Int): Double {
        val c = (channel and 0xFF) / 255.0
        return if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    }

    fun relativeLuminance(argb: Int): Double {
        val r = (argb ushr 16) and 0xFF
        val g = (argb ushr 8) and 0xFF
        val b = argb and 0xFF
        return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b)
    }

    fun contrastRatio(foregroundArgb: Int, backgroundArgb: Int): Double {
        val fg = relativeLuminance(foregroundArgb)
        val bg = relativeLuminance(backgroundArgb)
        return (max(fg, bg) + 0.05) / (min(fg, bg) + 0.05)
    }

    /** Lifts low-luminance explicit text colors on dark backgrounds and enforces >= 4.5:1 contrast. */
    fun contrastAwareTextColor(foregroundArgb: Int, backgroundArgb: Int): Int {
        if (contrastRatio(foregroundArgb, backgroundArgb) >= 4.5) return foregroundArgb
        val blackArgb = 0xFF000000.toInt()
        val whiteArgb = 0xFFFFFFFF.toInt()
        return if (contrastRatio(blackArgb, backgroundArgb) >= contrastRatio(whiteArgb, backgroundArgb)) {
            blackArgb
        } else {
            whiteArgb
        }
    }
}
`;
}

function generateSecureStorageHelperKt(pkg: string): string {
  return `package ${pkg}.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed Android Keystore AES-256-GCM helper for sensitive local values
 * (session tokens, small preferences). No third-party crypto dependency required.
 */
object SecureStorageHelper {
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEY_ALIAS = "nice_factory_aes_key"
    private const val PREFS_NAME = "secure_app_prefs"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val GCM_TAG_BITS = 128

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val existing = keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
        if (existing != null) return existing.secretKey

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    fun putString(context: Context, key: String, value: String) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val encoded = Base64.encodeToString(iv, Base64.NO_WRAP) + ":" +
            Base64.encodeToString(encrypted, Base64.NO_WRAP)
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(key, encoded)
            .apply()
    }

    fun getString(context: Context, key: String): String? {
        val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(key, null) ?: return null
        val parts = raw.split(":")
        if (parts.size != 2) return null
        return try {
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val encrypted = Base64.decode(parts[1], Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            String(cipher.doFinal(encrypted), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }
    }

    fun remove(context: Context, key: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(key)
            .apply()
    }
}
`;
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

  const slug =
    project.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'android-app';
  const fileName = `${slug}-v${project.buildConfig.versionName}-build${project.buildConfig.versionCode}.zip`;
  await saveOrShareBlob(blob, fileName);
  return fileName;
}

export interface SecurityFinding {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  category?: string;
  title: string;
  detail: string;
  evidence?: string;
  remediation?: string;
  file?: string;
}

export function analyzeProjectSecurity(
  project: AndroidProject,
  files: GeneratedFile[]
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const addFinding = (f: SecurityFinding) => {
    if (!findings.some((existing) => existing.id === f.id)) findings.push(f);
  };

  const secretPatterns = [
    { regex: /AIza[0-9A-Za-z\-_]{30,}/, label: 'Possible Google API key detected', cat: 'secrets' },
    { regex: /sk-[0-9A-Za-z]{20,}/, label: 'Possible secret API token detected', cat: 'secrets' },
    { regex: /ghp_[0-9A-Za-z]{20,}/, label: 'Possible GitHub personal token detected', cat: 'secrets' },
    { regex: /storePassword\s*=\s*"[^"]+"/, label: 'Hardcoded keystore password detected', cat: 'secrets' },
    { regex: /keyPassword\s*=\s*"[^"]+"/, label: 'Hardcoded signing key password detected', cat: 'secrets' },
  ];

  const codePatterns: Array<{
    regex: RegExp;
    severity: 'info' | 'warning' | 'critical';
    category: string;
    title: string;
    detail: string;
    remediation: string;
    fileTest?: (p: string) => boolean;
  }> = [
    {
      regex: /android:usesCleartextTraffic\s*=\s*"true"/,
      severity: 'warning',
      category: 'network',
      title: 'Cleartext HTTP traffic enabled in Manifest',
      detail: 'Unencrypted HTTP allows traffic interception or tampering on public networks.',
      remediation: 'Use HTTPS endpoints and restrict cleartext only to localhost debug configs.',
      fileTest: (p) => p.endsWith('AndroidManifest.xml'),
    },
    {
      regex: /MANAGE_EXTERNAL_STORAGE/,
      severity: 'warning',
      category: 'permissions',
      title: 'Excessive MANAGE_EXTERNAL_STORAGE permission requested',
      detail: 'All-files access is restricted on Google Play and increases user privacy exposure.',
      remediation: 'Use Android Storage Access Framework (SAF) and MediaStore instead.',
      fileTest: (p) => p.endsWith('AndroidManifest.xml'),
    },
    {
      regex: /REQUEST_INSTALL_PACKAGES|SYSTEM_ALERT_WINDOW/,
      severity: 'warning',
      category: 'permissions',
      title: 'High-risk Android system permission requested',
      detail: 'Special permissions require explicit user rationale and strict Play policy justification.',
      remediation: 'Keep only if required by core user functionality; document justification in App Spec.',
      fileTest: (p) => p.endsWith('AndroidManifest.xml'),
    },
    {
      regex: /Uri\.parse\s*\(\s*"file:\/\//,
      severity: 'warning',
      category: 'file-sharing',
      title: 'Direct file:// URI exposure detected',
      detail: 'Exposing file:// URIs throws FileUriExposedException on Android 7+ and weakens sandboxing.',
      remediation: 'Use FileProvider or SAF content:// URIs with scoped temporary grants.',
      fileTest: (p) => p.endsWith('.kt') || p.endsWith('.java'),
    },
    {
      regex: /\.\.\//,
      severity: 'warning',
      category: 'path-traversal',
      title: 'Potential relative parent path traversal sequence',
      detail: 'Unvalidated "../" path segments can escape intended app directories.',
      remediation: 'Canonicalize paths and assert the resolved target stays inside the base session root.',
      fileTest: (p) => p.endsWith('.kt') || p.endsWith('.java'),
    },
    {
      regex: /File\.createTempFile\s*\(/,
      severity: 'info',
      category: 'temp-files',
      title: 'Direct File.createTempFile() usage detected',
      detail: 'Unmanaged temporary files can linger on disk after crashes or chat termination.',
      remediation: 'Route temporary attachments through TempAttachmentManager with verified cleanup.',
      fileTest: (p) => (p.endsWith('.kt') || p.endsWith('.java')) && !p.includes('TempAttachmentManager'),
    },
    {
      regex: /Log\.(d|i|v|w|e)\s*\([^)]*(password|secret|token|apiKey|authorization)/i,
      severity: 'critical',
      category: 'logging',
      title: 'Possible sensitive credential written to Logcat',
      detail: 'Debug logs can leak secrets, tokens, or personal credentials via ADB/crash dumps.',
      remediation: 'Never log passwords, tokens, API keys, or raw user attachment contents.',
      fileTest: (p) => p.endsWith('.kt') || p.endsWith('.java'),
    },
    {
      regex: /addJavascriptInterface\s*\(/,
      severity: 'critical',
      category: 'webview',
      title: 'WebView JavaScript bridge interface exposed',
      detail: 'Improperly restricted JS bridges can allow untrusted web content to invoke native code.',
      remediation: 'Validate origins strictly, load only trusted assets, and annotate only minimal @JavascriptInterface methods.',
      fileTest: (p) => p.endsWith('.kt') || p.endsWith('.java'),
    },
    {
      regex: /setAllowFileAccessFromFileURLs\s*\(\s*true\s*\)|setAllowUniversalAccessFromFileURLs\s*\(\s*true\s*\)/,
      severity: 'critical',
      category: 'webview',
      title: 'Unsafe WebView file-URL cross-origin access enabled',
      detail: 'Allows loaded local HTML to read arbitrary app-accessible files.',
      remediation: 'Disable file-URL universal access and serve bundled assets via WebViewAssetLoader.',
      fileTest: (p) => p.endsWith('.kt') || p.endsWith('.java'),
    },
    {
      regex: /implementation\s*\(\s*"[^"]+:\d+\.\+"/,
      severity: 'warning',
      category: 'dependencies',
      title: 'Dynamic Gradle dependency version (+) detected',
      detail: 'Floating dependency versions reduce build reproducibility and increase supply-chain risk.',
      remediation: 'Pin explicit tested library versions in app/build.gradle.kts.',
      fileTest: (p) => p.endsWith('.gradle.kts') || p.endsWith('.gradle'),
    },
  ];

  for (const file of files) {
    for (const pat of secretPatterns) {
      const m = file.content.match(pat.regex);
      if (m) {
        addFinding({
          id: `${file.path}-${pat.label}`,
          severity: 'critical',
          category: pat.cat,
          title: pat.label,
          detail: 'Move credentials to local keystore.properties or CI environment variables.',
          evidence: m[0].slice(0, 60),
          remediation: 'Remove the hardcoded secret from source files and rotate it immediately.',
          file: file.path,
        });
      }
    }

    for (const rule of codePatterns) {
      if (rule.fileTest && !rule.fileTest(file.path)) continue;
      const m = file.content.match(rule.regex);
      if (m) {
        addFinding({
          id: `${file.path}-${rule.category}-${rule.title}`,
          severity: rule.severity,
          category: rule.category,
          title: rule.title,
          detail: rule.detail,
          evidence: m[0].trim().slice(0, 90),
          remediation: rule.remediation,
          file: file.path,
        });
      }
    }

    // Exported Android component without intent-filter or explicit android:permission
    if (file.path.endsWith('AndroidManifest.xml')) {
      const compMatches = file.content.match(/<(activity|service|receiver|provider)\b[\s\S]*?(?:\/>|<\/\1>)/g) || [];
      for (const block of compMatches) {
        const isExported = /android:exported\s*=\s*"true"/.test(block);
        const hasFilter = /<intent-filter>/.test(block);
        const hasPerm = /android:permission\s*=/.test(block);
        if (isExported && !hasFilter && !hasPerm) {
          const nameMatch = block.match(/android:name\s*=\s*"([^"]+)"/);
          const compName = nameMatch ? nameMatch[1] : 'component';
          addFinding({
            id: `exported-${compName}`,
            severity: 'warning',
            category: 'components',
            title: `Exported Android component without permission guard: ${compName}`,
            detail: 'External apps could launch or bind to this component directly.',
            evidence: `android:exported="true" on ${compName}`,
            remediation: 'Set android:exported="false" unless external apps intentionally need access, or guard with android:permission.',
            file: file.path,
          });
        }
      }
    }
  }

  if (project.buildConfig.variant === 'release' && !project.buildConfig.minifyEnabled) {
    addFinding({
      id: 'release-minify',
      severity: 'warning',
      category: 'release',
      title: 'R8 code shrinking is disabled for Release',
      detail: 'Enable minifyEnabled in Build Engine settings to shrink APK size and obfuscate bytecode.',
      remediation: 'Turn on minifyEnabled in Build Engine release settings and keep Room/ViewBinding rules.',
      file: 'app/build.gradle.kts',
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: 'clean-scan',
      severity: 'info',
      category: 'summary',
      title: 'No hardcoded secrets or critical static security issues found',
      detail: `Scanned ${files.length} generated files across ${project.packageName} (secrets, network, exported components, permissions, file sharing, path traversal, temp cleanup, logs, WebView bridges, Gradle dependencies).`,
      remediation: 'Keep signing keys outside Git and run device/DAST testing before public Play release.',
    });
  }

  return findings;
}

export function runProjectQualityAudit(
  project: AndroidProject,
  files: GeneratedFile[]
): QualityCheckItem[] {
  const checks: QualityCheckItem[] = [];
  const filePaths = new Set(files.map((f) => f.path));
  const pkgPath = toPackagePath(project.packageName);
  const manifest = files.find((f) => f.path === 'app/src/main/AndroidManifest.xml')?.content || '';

  checks.push({
    id: 'manifest-package',
    area: 'Manifest & SDK',
    check: 'AndroidManifest.xml & SDK configuration',
    status: manifest.includes('<manifest') && project.minSdk >= 21 ? 'passed' : 'warning',
    detail: `minSdk ${project.minSdk}, targetSdk ${project.targetSdk}, ${project.screens.length} declared screen(s).`,
  });

  const hasBroadStorage = manifest.includes('MANAGE_EXTERNAL_STORAGE');
  checks.push({
    id: 'scoped-storage',
    area: 'Storage & Permissions',
    check: 'Scoped storage policy (no MANAGE_EXTERNAL_STORAGE)',
    status: hasBroadStorage ? 'warning' : 'passed',
    detail: hasBroadStorage
      ? 'Broad MANAGE_EXTERNAL_STORAGE detected; prefer Android SAF.'
      : 'Uses scoped permissions and Android SAF without broad storage access.',
  });

  const hasSafHelper = filePaths.has(`app/src/main/java/${pkgPath}/storage/SafStorageManager.kt`);
  if (projectNeedsSaf(project)) {
    checks.push({
      id: 'saf-helper',
      area: 'Storage & Permissions',
      check: 'SAF Internal/SD picker & safe copy helper',
      status: project.language === 'java' ? 'warning' : hasSafHelper ? 'passed' : 'warning',
      detail:
        project.language === 'java'
          ? 'Java starter generates minimal MainActivity.java; select Kotlin for full SAF/Media3 helpers.'
          : hasSafHelper
            ? 'SafStorageManager.kt included with persistable URI grants and 64 KB chunked copy.'
            : 'SafStorageManager.kt is missing.',
    });
  }

  if (project.plugins.includes('media3')) {
    const hasAudio = filePaths.has(`app/src/main/java/${pkgPath}/media/AudioPlaybackHelper.kt`);
    const hasService = filePaths.has(`app/src/main/java/${pkgPath}/service/PlaybackService.kt`);
    const hasMp3Engine = filePaths.has(`app/src/main/java/${pkgPath}/media/Mp3FrameProcessor.kt`);
    const hasScanner = filePaths.has(`app/src/main/java/${pkgPath}/media/MediaStoreAudioScanner.kt`);
    const hasHistory = filePaths.has(`app/src/main/java/${pkgPath}/storage/LocalHistoryStore.kt`);
    checks.push({
      id: 'media3-helpers',
      area: 'Media & Playback',
      check: 'Media3 playback + MediaStore scanner + MP3 frame-sync engine',
      status:
        project.language === 'kotlin' && hasAudio && hasService && hasMp3Engine && hasScanner && hasHistory
          ? 'passed'
          : 'warning',
      detail:
        project.language === 'kotlin' && hasAudio && hasService && hasMp3Engine && hasScanner && hasHistory
          ? 'AudioPlaybackHelper, PlaybackService, MediaStoreAudioScanner, Mp3FrameProcessor, and LocalHistoryStore generated.'
          : 'Full audio engine classes require Kotlin mode.',
    });
  }

  const requiredEngines = getDomainEngineDescriptors(project);
  if (requiredEngines.length > 0) {
    const missingEngines = requiredEngines.filter(
      (eng) => !filePaths.has(`app/src/main/java/${pkgPath}/${eng.relativePath}`)
    );
    checks.push({
      id: 'domain-engines',
      area: 'Feature-Specific Engine',
      check: `Native domain engine(s): ${requiredEngines.map((e) => e.id).join(', ')}`,
      status: project.language === 'kotlin' && missingEngines.length === 0 ? 'passed' : 'warning',
      detail:
        project.language !== 'kotlin'
          ? 'Switch language to Kotlin to emit native domain engines (Waveform, Video, PDF, Game, Image).'
          : missingEngines.length === 0
            ? requiredEngines.map((e) => e.label).join(' · ')
            : `Missing native engine(s): ${missingEngines.map((e) => e.relativePath).join(', ')}.`,
    });
  }

  // Strict stub / Snackbar-only button & fake-list audit
  const stubFiles: string[] = [];
  for (const f of files) {
    if (!f.path.endsWith('Activity.kt')) continue;
    const snackbarOnlyMatches = f.content.match(/setOnClickListener\s*\{\s*Snackbar\.make\(binding\.root,\s*"[^"]+",\s*Snackbar\.LENGTH_SHORT\)\.show\(\)\s*\}/g);
    if (snackbarOnlyMatches && snackbarOnlyMatches.length > 0) {
      stubFiles.push(`${f.path.split('/').pop()} (${snackbarOnlyMatches.length})`);
    }
  }
  checks.push({
    id: 'no-dummy-stubs',
    area: 'Honesty & Wiring',
    check: 'Zero Snackbar-only stub buttons in Activities',
    status: stubFiles.length === 0 ? 'passed' : 'warning',
    detail:
      stubFiles.length === 0
        ? 'All interactive buttons are wired to real navigation, SAF, MediaStore, Media3, MP3 processing, share, or Room dialogs.'
        : `Snackbar-only placeholder listeners found in: ${stubFiles.join(', ')}.`,
  });

  const fakeListFiles = files
    .filter((f) => /Picker|Import|Export|MainActivity/.test(f.path) && f.path.endsWith('Activity.kt'))
    .filter((f) => project.plugins.includes('media3') && /"Ready · Offline"/.test(f.content))
    .map((f) => f.path.split('/').pop());
  if (project.plugins.includes('media3')) {
    checks.push({
      id: 'no-fake-audio-lists',
      area: 'Honesty & Wiring',
      check: 'Real MediaStore / Export History (no fake hardcoded MP3 names)',
      status: fakeListFiles.length === 0 ? 'passed' : 'warning',
      detail:
        fakeListFiles.length === 0
          ? 'Picker, Join queue, and Recent Exports load real device/persisted data.'
          : `Sample placeholder entries detected in: ${fakeListFiles.join(', ')}.`,
    });
  }

  const hasDayColors = filePaths.has('app/src/main/res/values/colors.xml');
  const hasNightColors = filePaths.has('app/src/main/res/values-night/colors.xml');
  checks.push({
    id: 'day-night-theme',
    area: 'UI & Theme',
    check: 'Material 3 Day & Night color resources',
    status: hasDayColors && hasNightColors ? 'passed' : 'warning',
    detail:
      hasDayColors && hasNightColors
        ? 'Both values/colors.xml and values-night/colors.xml present.'
        : 'Missing Day or Night color XML.',
  });

  const hasJUnit = filePaths.has(`app/src/test/java/${pkgPath}/AppVerificationTest.kt`);
  checks.push({
    id: 'junit-suite',
    area: 'Automated Tests',
    check: 'JUnit test suite for Gradle testDebugUnitTest',
    status: hasJUnit ? 'passed' : 'warning',
    detail: hasJUnit
      ? 'AppVerificationTest.kt included and executed by GitHub Actions CI.'
      : 'No unit test class generated (Kotlin mode includes JUnit tests automatically).',
  });

  const secFindings = analyzeProjectSecurity(project, files);
  const hasCritical = secFindings.some((f) => f.severity === 'critical');
  checks.push({
    id: 'security-scan',
    area: 'Security',
    check: 'Hardcoded secret / keystore check',
    status: hasCritical ? 'warning' : 'passed',
    detail: secFindings[0]?.title || 'Clean scan.',
  });

  const hasKeystoreHelper = filePaths.has(`app/src/main/java/${pkgPath}/security/SecureStorageHelper.kt`);
  if (project.language === 'kotlin') {
    checks.push({
      id: 'keystore-helper',
      area: 'Security',
      check: 'Android Keystore AES-256-GCM helper',
      status: hasKeystoreHelper ? 'passed' : 'warning',
      detail: hasKeystoreHelper
        ? 'SecureStorageHelper.kt included for hardware-backed encrypted preferences.'
        : 'SecureStorageHelper.kt missing.',
    });
  }

  const hasRtl = manifest.includes('android:supportsRtl="true"');
  const hasHi = filePaths.has('app/src/main/res/values-hi/strings.xml');
  const hasUr = filePaths.has('app/src/main/res/values-ur/strings.xml');
  const hasAr = filePaths.has('app/src/main/res/values-ar/strings.xml');
  checks.push({
    id: 'rtl-localization',
    area: 'Localization & RTL',
    check: 'Multi-language strings (EN/HI/UR/AR) & RTL manifest flag',
    status: hasRtl && hasHi && hasUr && hasAr ? 'passed' : 'warning',
    detail:
      hasRtl && hasHi && hasUr && hasAr
        ? 'supportsRtl enabled with English, Hindi, Urdu (RTL), and Arabic (RTL) string resources.'
        : 'One or more localized strings.xml resources or supportsRtl is missing.',
  });

  const dimens = files.find((f) => f.path === 'app/src/main/res/values/dimens.xml')?.content || '';
  const hasTouchTarget = dimens.includes('48dp');
  checks.push({
    id: 'accessibility-touch',
    area: 'Accessibility',
    check: 'Minimum 48dp touch target dimension',
    status: hasTouchTarget ? 'passed' : 'warning',
    detail: hasTouchTarget
      ? 'res/values/dimens.xml defines touch_target = 48dp for accessible tap areas.'
      : 'Add touch_target = 48dp to res/values/dimens.xml.',
  });

  // Honest device-only pending checks (never fake as passed!)
  checks.push({
    id: 'ci-build-compile',
    area: 'Build & Install',
    check: 'Gradle unit tests & APK compilation on GitHub Actions',
    status: 'pending',
    detail: 'Run Build APK to execute gradle testDebugUnitTest assembleDebug in CI.',
  });
  checks.push({
    id: 'device-runtime',
    area: 'Real Device QA',
    check: 'Physical phone permissions, SAF SD card write & performance',
    status: 'pending',
    detail: 'Cannot be verified without installing the APK on a physical Android device or emulator.',
  });

  if (project.knownLimitations && project.knownLimitations.length > 0) {
    checks.push({
      id: 'known-limitations',
      area: 'Scope Honesty',
      check: `${project.knownLimitations.length} known limitation(s) documented`,
      status: 'warning',
      detail: project.knownLimitations[0],
    });
  }

  return checks;
}

export function generateComposePreviewForScreen(
  screen: ScreenSpec,
  project: AndroidProject
): string {
  const fnName = `${toClassName(screen.name, 'Main').replace(/Activity$/i, '')}Screen`;
  const body = screen.components
    .map((c) => {
      const label = escapeKotlin(c.label || 'Label');
      switch (c.type) {
        case 'toolbar':
          return `        TopAppBar(title = { Text("${label}") })`;
        case 'text':
          return `        Text(text = "${label}", style = MaterialTheme.typography.bodyLarge)`;
        case 'button':
        case 'fab':
          return `        Button(onClick = { /* ${c.actionType || 'none'} */ }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {\n            Text("${label}")\n        }`;
        case 'input':
          return `        OutlinedTextField(value = "", onValueChange = {}, label = { Text("${label}") }, modifier = Modifier.fillMaxWidth())`;
        case 'switch':
          return `        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {\n            Text("${label}", modifier = Modifier.weight(1f))\n            Switch(checked = false, onCheckedChange = {})\n        }`;
        case 'card':
          return `        Card(modifier = Modifier.fillMaxWidth()) {\n            Text("${label}", modifier = Modifier.padding(16.dp))\n        }`;
        case 'list':
          return `        LazyColumn(modifier = Modifier.fillMaxWidth()) {\n            item { Text("${label}") }\n        }`;
        default:
          return `        Text("${label}")`;
      }
    })
    .join('\n');

  return `package ${project.packageName}.ui.compose

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

// Synced Jetpack Compose preview for ${screen.layoutName}.xml
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ${fnName}() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
${body || '        Text("Empty screen")'}
    }
}
`;
}
