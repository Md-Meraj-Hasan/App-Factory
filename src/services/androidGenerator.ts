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

function escapeKotlin(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function safeIdentifier(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `v_${cleaned}` : cleaned;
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

export function generateLayoutXml(screen: ScreenSpec): string {
  const body = screen.components.map(renderComponentXml).join('\n\n');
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
    val subtitle: String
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

    fun addItem(title: String, subtitle: String) {
        val next = UiRecord(System.currentTimeMillis(), title, subtitle)
        allItems.add(0, next)
        items.add(0, next)
        notifyItemInserted(0)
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
    let className = idx === 0 ? 'MainActivity' : `${toClassName(s.name, `Screen${idx + 1}`)}Activity`;
    if (idx > 0 && used.has(className)) {
      let suffix = idx + 1;
      while (used.has(`${className}${suffix}`)) suffix++;
      className = `${className}${suffix}`;
    }
    used.add(className);
    byIndex.push(className);
    lookup.set(s.name.toLowerCase(), className);
    lookup.set(s.layoutName.toLowerCase(), className);
  });

  return { byIndex, lookup };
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
    private val handler = Handler(Looper.getMainLooper())
    private var stopRunnable: Runnable? = null

    fun playUri(uri: Uri) {
        cancelRangeTimer()
        player.setMediaItem(MediaItem.fromUri(uri))
        player.prepare()
        player.play()
    }

    fun previewRange(uri: Uri, startMs: Long, endMs: Long) {
        cancelRangeTimer()
        val safeStart = startMs.coerceAtLeast(0L)
        player.setMediaItem(MediaItem.fromUri(uri))
        player.prepare()
        player.seekTo(safeStart)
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

    fun setVolume(volume: Float) {
        player.volume = volume.coerceIn(0f, 1f)
    }

    fun currentPositionMs(): Long = player.currentPosition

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

function generateJUnitVerificationTestKt(project: AndroidProject): string {
  const pkg = project.packageName;
  const hasMedia3 = project.plugins.includes('media3');
  const hasSaf = projectNeedsSaf(project);
  return `package ${pkg}

${hasMedia3 ? `import ${pkg}.media.AudioPlaybackHelper\n` : ''}${hasSaf ? `import ${pkg}.storage.SafStorageManager\n` : ''}import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    @Test
    fun timeRangeParsingWorks() {
        assertEquals(65000L, AudioPlaybackHelper.parseTimeMs("01:05"))
        assertEquals(12500L, AudioPlaybackHelper.parseTimeMs("12500"))
        assertEquals("01:05", AudioPlaybackHelper.formatDurationMs(65000L))
        assertTrue(AudioPlaybackHelper.isValidRange(1000L, 5000L))
        assertFalse(AudioPlaybackHelper.isValidRange(5000L, 5000L))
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
}}
`;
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
  const usesSafOpenSingle = interactive.some((c) => c.actionTarget === 'saf_open_file');
  const usesSafOpenSingleAudio = interactive.some((c) => c.actionTarget === 'saf_open_single_audio');
  const usesSafOpenMultiAudio = interactive.some((c) => c.actionTarget === 'saf_open_multiple_audio');
  const usesSafOpenTree = interactive.some((c) => c.actionTarget === 'saf_open_tree');
  const usesSafCreateAudio = interactive.some((c) => c.actionTarget === 'saf_create_audio');
  const usesSafCreateFile = interactive.some((c) => c.actionTarget === 'saf_create_file');
  const usesAudioControl = hasMedia3 && interactive.some((c) => (c.actionTarget || '').startsWith('audio_'));
  const needsAnySafLauncher =
    hasSaf &&
    (usesSafOpenSingle ||
      usesSafOpenSingleAudio ||
      usesSafOpenMultiAudio ||
      usesSafOpenTree ||
      usesSafCreateAudio ||
      usesSafCreateFile);

  const startInput = screen.components.find((c) => /start/i.test(c.viewId) && c.type === 'input');
  const endInput = screen.components.find((c) => /end/i.test(c.viewId) && c.type === 'input');
  const outputNameInput = screen.components.find((c) => /outputname/i.test(c.viewId) && c.type === 'input');

  const sampleRecords = (project.sampleItems && project.sampleItems.length > 0
    ? project.sampleItems
    : [`${project.name} Entry 1`, `${project.name} Entry 2`]
  )
    .map(
      (item, i) => `            UiRecord(${i + 1}L, "${escapeKotlin(item)}", "Ready · Offline")`
    )
    .join(',\n');

  const needsIntent = interactive.some((c) => c.actionType === 'navigate' || c.actionType === 'share');
  const needsDialog = interactive.some((c) => c.actionType === 'add_record') && lists.length > 0;
  const needsNightMode = switches.length > 0;

  const runtimePerms: string[] = [];
  if (isMain) {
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
    isMain &&
    (runtimePerms.length > 0 ||
      project.plugins.includes('media3') ||
      project.plugins.includes('notifications'));

  const setupLines: string[] = [];
  if (lists.length > 0) {
    setupLines.push(`        adapter = RecordAdapter(
            onClick = { item ->
                Snackbar.make(binding.root, item.title, Snackbar.LENGTH_SHORT).show()
            },
            onLongClick = { item ->
                Snackbar.make(binding.root, "Selected: \${item.title}", Snackbar.LENGTH_SHORT).show()
            }
        )
        binding.${safeIdentifier(lists[0].viewId, lists[0].id)}.layoutManager = LinearLayoutManager(this)
        binding.${safeIdentifier(lists[0].viewId, lists[0].id)}.adapter = adapter
        adapter?.submitList(listOf(
${sampleRecords}
        ))`);

    if (searchInput) {
      setupLines.push(`        binding.${safeIdentifier(searchInput.viewId, searchInput.id)}.doOnTextChanged { text, _, _, _ ->
            adapter?.filter(text?.toString().orEmpty())
        }`);
    }
    if (tabsComp) {
      setupLines.push(`        binding.${safeIdentifier(tabsComp.viewId, tabsComp.id)}.addOnTabSelectedListener(object : com.google.android.material.tabs.TabLayout.OnTabSelectedListener {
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

  for (const sw of switches) {
    setupLines.push(`        binding.${safeIdentifier(sw.viewId, sw.id)}.setOnCheckedChangeListener { _, isChecked ->
            AppCompatDelegate.setDefaultNightMode(
                if (isChecked) AppCompatDelegate.MODE_NIGHT_YES else AppCompatDelegate.MODE_NIGHT_NO
            )
        }`);
  }

  for (const c of interactive) {
    const vid = safeIdentifier(c.viewId, c.id);
    const target = c.actionTarget || '';

    if (c.actionType === 'navigate' && target) {
      const targetClass = navLookup.get(target.toLowerCase()) || '';
      if (targetClass && targetClass !== className) {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            startActivity(Intent(this, ${targetClass}::class.java))
        }`);
        continue;
      }
    }
    if (c.actionType === 'open_plugin' && hasSaf) {
      if (target === 'saf_open_file') {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            openSingleFileLauncher.launch(arrayOf("*/*"))
        }`);
        continue;
      }
      if (target === 'saf_open_single_audio') {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            openSingleAudioLauncher.launch(arrayOf("audio/*"))
        }`);
        continue;
      }
      if (target === 'saf_open_multiple_audio') {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            openMultipleAudioLauncher.launch(arrayOf("audio/*"))
        }`);
        continue;
      }
      if (target === 'saf_open_tree') {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            openTreeLauncher.launch(null)
        }`);
        continue;
      }
      if (target === 'saf_create_audio') {
        const defaultName = 'edited_copy.mp3';
        setupLines.push(`        binding.${vid}.setOnClickListener {
            if (lastSelectedFileUri == null) {
                Snackbar.make(binding.root, "First pick a source audio file via SAF.", Snackbar.LENGTH_LONG).show()
            } else {
                val suggested = ${
                  outputNameInput
                    ? `binding.${safeIdentifier(outputNameInput.viewId, outputNameInput.id)}.text?.toString()?.trim().takeUnless { it.isNullOrEmpty() } ?: "${defaultName}"`
                    : `"${defaultName}"`
                }
                createAudioLauncher.launch(suggested)
            }
        }`);
        continue;
      }
      if (target === 'saf_create_file') {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            if (lastSelectedFileUri == null) {
                Snackbar.make(binding.root, "First pick a source file via SAF.", Snackbar.LENGTH_LONG).show()
            } else {
                createGenericFileLauncher.launch("exported_copy")
            }
        }`);
        continue;
      }
    }
    if (c.actionType === 'open_plugin' && usesAudioControl) {
      if (target === 'audio_preview_range') {
        const sExpr = startInput
          ? `AudioPlaybackHelper.parseTimeMs(binding.${safeIdentifier(startInput.viewId, startInput.id)}.text?.toString().orEmpty()) ?: 0L`
          : '0L';
        const eExpr = endInput
          ? `AudioPlaybackHelper.parseTimeMs(binding.${safeIdentifier(endInput.viewId, endInput.id)}.text?.toString().orEmpty()) ?: 0L`
          : '0L';
        setupLines.push(`        binding.${vid}.setOnClickListener {
            val uri = lastSelectedFileUri
            if (uri == null) {
                Snackbar.make(binding.root, "Select an audio file first in Import.", Snackbar.LENGTH_LONG).show()
            } else {
                val startMs = ${sExpr}
                val endMs = ${eExpr}
                if (endMs > 0L && !AudioPlaybackHelper.isValidRange(startMs, endMs)) {
                    Snackbar.make(binding.root, "End time must be greater than start time.", Snackbar.LENGTH_SHORT).show()
                } else {
                    audioHelper?.previewRange(uri, startMs, endMs)
                    Snackbar.make(binding.root, "Previewing from \${AudioPlaybackHelper.formatDurationMs(startMs)}", Snackbar.LENGTH_SHORT).show()
                }
            }
        }`);
        continue;
      }
      if (target === 'audio_play') {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            val uri = lastSelectedFileUri
            if (uri == null) {
                Snackbar.make(binding.root, "Select an audio file first in Import.", Snackbar.LENGTH_LONG).show()
            } else {
                audioHelper?.playUri(uri)
            }
        }`);
        continue;
      }
      if (target === 'audio_pause') {
        setupLines.push(`        binding.${vid}.setOnClickListener { audioHelper?.pause() }`);
        continue;
      }
      if (target === 'audio_stop') {
        setupLines.push(`        binding.${vid}.setOnClickListener { audioHelper?.stop() }`);
        continue;
      }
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
    setupLines.push(`        binding.${vid}.setOnClickListener {
            Snackbar.make(binding.root, "${escapeKotlin(c.label)}", Snackbar.LENGTH_SHORT).show()
        }`);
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
  if (lists.length > 0 && searchInput) imports.add('import androidx.core.widget.doOnTextChanged');
  if (hasPermHelperCalls || needsAnySafLauncher) {
    imports.add('import androidx.activity.result.contract.ActivityResultContracts');
  }
  if (hasPermHelperCalls) imports.add(`import ${pkg}.permissions.PermissionHelper`);
  if (needsAnySafLauncher || usesAudioControl) imports.add('import android.net.Uri');
  if (needsAnySafLauncher) imports.add(`import ${pkg}.storage.SafStorageManager`);
  if (usesAudioControl) imports.add(`import ${pkg}.media.AudioPlaybackHelper`);

  const properties: string[] = [`    private lateinit var binding: ${bindingClass}`];
  if (lists.length > 0) properties.push('    private var adapter: RecordAdapter? = null');
  if (usesAudioControl) properties.push('    private var audioHelper: AudioPlaybackHelper? = null');

  if (hasPermHelperCalls) {
    properties.push(`
    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val denied = results.values.any { !it }
        if (denied) {
            Snackbar.make(binding.root, "Some permissions were denied. You can still use SAF file picking.", Snackbar.LENGTH_LONG).show()
        }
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
                ? '\n            adapter?.addItem(info.displayName, SafStorageManager.formatFileSize(info.sizeBytes))'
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
            val info = SafStorageManager.readFileInfo(this, uri)${
              lists.length > 0
                ? '\n            adapter?.addItem(info.displayName, "${info.mimeType} · ${SafStorageManager.formatFileSize(info.sizeBytes)}")'
                : ''
            }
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
            val info = SafStorageManager.readFileInfo(this, uri)${
              lists.length > 0
                ? '\n            adapter?.addItem(info.displayName, SafStorageManager.formatFileSize(info.sizeBytes))'
                : ''
            }
        }
        if (uris.isNotEmpty()) {
            Snackbar.make(binding.root, "Imported \${uris.size} audio file(s).", Snackbar.LENGTH_SHORT).show()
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
                ? '\n            adapter?.addItem("SAF Folder Granted", uri.toString())'
                : ''
            }
            Snackbar.make(binding.root, "Folder access saved across restarts.", Snackbar.LENGTH_SHORT).show()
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
            result.onSuccess { bytes ->${
              lists.length > 0
                ? '\n                adapter?.addItem("Exported Copy", SafStorageManager.formatFileSize(bytes))'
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

  const needsCompanion = isMain && (hasSaf || usesAudioControl);
  const companionBlock = needsCompanion
    ? `
    companion object {
        var lastSelectedFileUri: Uri? = null
        var lastSelectedFolderUri: Uri? = null
    }
`
    : '';
  // Secondary activities reference MainActivity.lastSelectedFileUri
  const refPrefix = !isMain && (needsAnySafLauncher || usesAudioControl) ? 'MainActivity.' : '';
  const bodyCode = setupLines
    .join('\n\n')
    .replace(/\blastSelectedFileUri\b/g, `${refPrefix}lastSelectedFileUri`)
    .replace(/\blastSelectedFolderUri\b/g, `${refPrefix}lastSelectedFolderUri`);
  const propCode = properties
    .join('\n')
    .replace(/\blastSelectedFileUri\b/g, `${refPrefix}lastSelectedFileUri`)
    .replace(/\blastSelectedFolderUri\b/g, `${refPrefix}lastSelectedFolderUri`);

  const destroyBlock = usesAudioControl
    ? `
    override fun onDestroy() {
        audioHelper?.release()
        audioHelper = null
        super.onDestroy()
    }
`
    : '';

  return `package ${pkg}

${Array.from(imports).sort().join('\n')}

class ${className} : AppCompatActivity() {

${propCode}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ${bindingClass}.inflate(layoutInflater)
        setContentView(binding.root)

${bodyCode || '        // Views synced from Nice App Factory'}
    }${destroyBlock}${companionBlock}}
`;
}

function generateMainActivityJava(project: AndroidProject): string {
  const mainScreen = project.screens[0];
  const buttonListeners = (mainScreen?.components || [])
    .filter((c) => c.type === 'button' || c.type === 'card' || c.type === 'fab')
    .map(
      (c) => `        binding.${safeIdentifier(c.viewId, c.id)}.setOnClickListener(v ->
            Snackbar.make(binding.getRoot(), "${escapeKotlin(c.label)}", Snackbar.LENGTH_SHORT).show()
        );`
    )
    .join('\n');

  const bindingClass = toBindingClass(mainScreen?.layoutName || 'activity_main');

  return `package ${project.packageName};

import android.os.Bundle;
import androidx.appcompat.app.AppCompatActivity;
import com.google.android.material.snackbar.Snackbar;
import ${project.packageName}.databinding.${bindingClass};

public class MainActivity extends AppCompatActivity {

    private ${bindingClass} binding;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        binding = ${bindingClass}.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

${buttonListeners || '        // Views synced from Nice App Factory'}
    }
}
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
  const extraActivities = project.screens
    .slice(1)
    .map((_, idx) => {
      const className = byIndex[idx + 1];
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
  ];

  // Activities + real native helpers (SAF, Permissions, Media3)
  const { byIndex: screenClasses, lookup: navLookup } = buildScreenClassMap(project);
  if (project.language === 'java') {
    files.push({
      path: `app/src/main/java/${pkgPath}/MainActivity.java`,
      language: 'java',
      content: generateMainActivityJava(project),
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
      path: `app/src/main/java/${pkgPath}/permissions/PermissionHelper.kt`,
      language: 'kotlin',
      content: generatePermissionHelperKt(project.packageName),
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
  }

  // Layout XML for every screen
  for (const screen of project.screens) {
    files.push({
      path: `app/src/main/res/layout/${screen.layoutName}.xml`,
      language: 'xml',
      content: generateLayoutXml(screen),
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

      - name: Run Unit Tests & Build Debug APK
        run: gradle testDebugUnitTest assembleDebug --no-daemon --stacktrace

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
      changelogLines ||
      `## v${project.buildConfig.versionName} (build ${project.buildConfig.versionCode})\n- Generated by Nice App Factory AI Agent.\n`
    }`,
  });

  // Project README
  files.push({
    path: 'README.md',
    language: 'markdown',
    content: `# ${project.name} (v${project.buildConfig.versionName})

Generated from scratch by **Nice App Factory AI Agent** (\`${project.packageName}\`).

## Summary
${project.summary}

## Features
${project.features.map((f) => `- ${f}`).join('\n')}

## Built-in Tools
${(project.toolsIncluded || ['Material 3 Day/Night Theme', 'Live ViewBinding']).map((t) => `- ${t}`).join('\n')}

## Enabled Plugins
${enabledPlugins.map((p) => `- **${p.name}** (${p.license})`).join('\n') || '- Core AndroidX / Material 3'}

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
    checks.push({
      id: 'media3-helpers',
      area: 'Media & Playback',
      check: 'Media3 ExoPlayer helper & PlaybackService',
      status: project.language === 'kotlin' && hasAudio && hasService ? 'passed' : 'warning',
      detail:
        project.language === 'kotlin' && hasAudio && hasService
          ? 'AudioPlaybackHelper.kt and PlaybackService.kt generated for playback and range preview.'
          : 'Full Media3 helper classes require Kotlin mode.',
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
