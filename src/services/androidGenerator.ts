import JSZip from 'jszip';
import { saveOrShareBlob } from './aiClient';
import {
  AndroidProject,
  DbColumn,
  DbTable,
  GeneratedFile,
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

function generateActivityClassKt(
  project: AndroidProject,
  screen: ScreenSpec,
  className: string,
  isMain: boolean
): string {
  const pkg = project.packageName;
  const bindingClass = toBindingClass(screen.layoutName);
  const lists = screen.components.filter((c) => c.type === 'list');
  const searchInput = screen.components.find((c) => c.type === 'input');
  const switches = screen.components.filter((c) => c.type === 'switch');
  const tabsComp = screen.components.find((c) => c.type === 'tabs');
  const interactive = screen.components.filter(
    (c) => c.type === 'button' || c.type === 'card' || c.type === 'fab'
  );

  const sampleRecords = (project.sampleItems && project.sampleItems.length > 0
    ? project.sampleItems
    : [`${project.name} Entry 1`, `${project.name} Entry 2`, `${project.name} Entry 3`]
  )
    .map(
      (item, i) => `            UiRecord(${i + 1}L, "${escapeKotlin(item)}", "Saved locally · Ready")`
    )
    .join(',\n');

  const navMap = new Map<string, string>();
  project.screens.forEach((s, idx) => {
    navMap.set(
      s.name.toLowerCase(),
      idx === 0 ? 'MainActivity' : `${toClassName(s.name, `Screen${idx + 1}`)}Activity`
    );
  });

  const needsIntent = interactive.some((c) => c.actionType === 'navigate' || c.actionType === 'share');
  const needsDialog = interactive.some((c) => c.actionType === 'add_record') && lists.length > 0;
  const needsNightMode = switches.length > 0;
  const needsPermissions = isMain && project.plugins.some((p) => {
    const def = PLUGIN_CATALOG.find((x) => x.id === p);
    return (def?.permissions?.length || 0) > 0;
  });

  const requiredPerms = Array.from(
    new Set(
      project.plugins.flatMap(
        (pid) => PLUGIN_CATALOG.find((p) => p.id === pid)?.permissions || []
      )
    )
  ).filter((p) => !p.includes('FOREGROUND_SERVICE') && !p.includes('WAKE_LOCK'));

  const setupLines: string[] = [];

  if (lists.length > 0) {
    const primaryList = lists[0];
    setupLines.push(`        val adapter = RecordAdapter(
            onClick = { item ->
                Snackbar.make(binding.root, item.title, Snackbar.LENGTH_SHORT).show()
            },
            onLongClick = { item ->
                Snackbar.make(binding.root, "Selected: \${item.title}", Snackbar.LENGTH_SHORT).show()
            }
        )
        binding.${safeIdentifier(primaryList.viewId, primaryList.id)}.layoutManager = LinearLayoutManager(this)
        binding.${safeIdentifier(primaryList.viewId, primaryList.id)}.adapter = adapter
        adapter.submitList(listOf(
${sampleRecords}
        ))`);

    if (searchInput) {
      setupLines.push(`        binding.${safeIdentifier(searchInput.viewId, searchInput.id)}.doOnTextChanged { text, _, _, _ ->
            adapter.filter(text?.toString().orEmpty())
        }`);
    }

    if (tabsComp) {
      setupLines.push(`        binding.${safeIdentifier(tabsComp.viewId, tabsComp.id)}.addOnTabSelectedListener(object : com.google.android.material.tabs.TabLayout.OnTabSelectedListener {
            override fun onTabSelected(tab: com.google.android.material.tabs.TabLayout.Tab?) {
                val label = tab?.text?.toString().orEmpty()
                adapter.filter(if (label.equals("All", true)) "" else label)
            }
            override fun onTabUnselected(tab: com.google.android.material.tabs.TabLayout.Tab?) {}
            override fun onTabReselected(tab: com.google.android.material.tabs.TabLayout.Tab?) {}
        })`);
    }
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
    if (c.actionType === 'navigate' && c.actionTarget) {
      const targetClass = navMap.get(c.actionTarget.toLowerCase()) || '';
      if (targetClass && targetClass !== className) {
        setupLines.push(`        binding.${vid}.setOnClickListener {
            startActivity(Intent(this, ${targetClass}::class.java))
        }`);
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
                        adapter.addItem(title, "Added just now")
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

  if (needsPermissions && requiredPerms.length > 0) {
    setupLines.push(`        permissionLauncher.launch(arrayOf(
${requiredPerms.map((p) => `            "${p}"`).join(',\n')}
        ))`);
  }

  const imports = [
    'import android.os.Bundle',
    'import androidx.appcompat.app.AppCompatActivity',
    'import com.google.android.material.snackbar.Snackbar',
    `import ${pkg}.databinding.${bindingClass}`,
  ];
  if (needsIntent) imports.push('import android.content.Intent');
  if (needsNightMode) imports.push('import androidx.appcompat.app.AppCompatDelegate');
  if (needsDialog) imports.push('import com.google.android.material.dialog.MaterialAlertDialogBuilder');
  if (lists.length > 0) {
    imports.push('import androidx.recyclerview.widget.LinearLayoutManager');
    imports.push(`import ${pkg}.ui.RecordAdapter`);
    imports.push(`import ${pkg}.ui.UiRecord`);
  }
  if (lists.length > 0 && searchInput) {
    imports.push('import androidx.core.widget.doOnTextChanged');
  }
  if (needsPermissions && requiredPerms.length > 0) {
    imports.push('import androidx.activity.result.contract.ActivityResultContracts');
  }

  const permProp =
    needsPermissions && requiredPerms.length > 0
      ? `\n    private val permissionLauncher = registerForActivityResult(\n        ActivityResultContracts.RequestMultiplePermissions()\n    ) { /* Permissions handled gracefully at runtime */ }\n`
      : '';

  return `package ${pkg}

${imports.sort().join('\n')}

class ${className} : AppCompatActivity() {

    private lateinit var binding: ${bindingClass}
${permProp}
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ${bindingClass}.inflate(layoutInflater)
        setContentView(binding.root)

${setupLines.join('\n\n') || '        // Views synced from Nice App Factory'}
    }
}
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

  const permLines = Array.from(perms)
    .map((p) => `    <uses-permission android:name="${p}" />`)
    .join('\n');

  const extraActivities = project.screens
    .slice(1)
    .map((s, idx) => {
      const className = `${toClassName(s.name, `Screen${idx + 2}`)}Activity`;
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

  // Activities (Kotlin creates dedicated Activity per screen with real navigation & tools)
  if (project.language === 'java') {
    files.push({
      path: `app/src/main/java/${pkgPath}/MainActivity.java`,
      language: 'java',
      content: generateMainActivityJava(project),
    });
  } else {
    project.screens.forEach((screen, idx) => {
      const className =
        idx === 0 ? 'MainActivity' : `${toClassName(screen.name, `Screen${idx + 1}`)}Activity`;
      files.push({
        path: `app/src/main/java/${pkgPath}/${className}.kt`,
        language: 'kotlin',
        content: generateActivityClassKt(project, screen, className, idx === 0),
      });
    });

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

      - name: Build Debug APK
        run: gradle assembleDebug --no-daemon --stacktrace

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
Push this folder to a GitHub repository. The included \`.github/workflows/build-android-apk.yml\` workflow compiles and uploads \`${project.name.replace(/[^a-zA-Z0-9-]/g, '-')}-v${project.buildConfig.versionName}-debug-apk\` automatically.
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
