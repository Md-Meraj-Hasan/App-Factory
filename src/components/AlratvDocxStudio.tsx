import React, { useMemo, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FileText,
  Layers,
  Pencil,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  ALRATV_DOC_META,
  ALRATV_ENTRIES,
  AlratvEntry,
  AlratvEntryKind,
} from '../data/alratv';
import {
  ALRATV_PALETTES,
  AlratvPaletteId,
  generateAlratvDocxBlob,
} from '../services/alratvDocx';

interface AlratvDocxStudioProps {
  onBack?: () => void;
  onOpenOriginalPdf?: () => void;
  onSwitchToDuaSaifi?: () => void;
  onShowToast?: (msg: string) => void;
}

export const AlratvDocxStudio: React.FC<AlratvDocxStudioProps> = ({
  onBack,
  onOpenOriginalPdf,
  onSwitchToDuaSaifi,
  onShowToast,
}) => {
  const [entries, setEntries] = useState<AlratvEntry[]>(() =>
    ALRATV_ENTRIES.map(e => ({ ...e }))
  );
  const [palette, setPalette] = useState<AlratvPaletteId>('royal');
  const [kindFilter, setKindFilter] = useState<'all' | AlratvEntryKind>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [arabicSizePt, setArabicSizePt] = useState<number>(40);
  const [terjumaSizePt, setTerjumaSizePt] = useState<number>(18);

  const hasEdits = useMemo(
    () => JSON.stringify(entries) !== JSON.stringify(ALRATV_ENTRIES),
    [entries]
  );

  const counts = useMemo(() => {
    let hadith = 0;
    let surah = 0;
    let quote = 0;
    for (const item of entries) {
      if (item.kind === 'hadith') hadith++;
      else if (item.kind === 'surah') surah++;
      else quote++;
    }
    return { total: entries.length, hadith, surah, quote };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter(entry => {
      if (kindFilter !== 'all' && entry.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        entry.arabic.toLowerCase().includes(q) ||
        entry.terjuma.toLowerCase().includes(q) ||
        entry.reference.toLowerCase().includes(q) ||
        entry.headerLabel.toLowerCase().includes(q) ||
        (entry.note && entry.note.toLowerCase().includes(q)) ||
        String(entry.id) === q
      );
    });
  }, [entries, kindFilter, searchQuery]);

  const activePalette = ALRATV_PALETTES[palette];

  const handleUpdateEntry = (
    id: number,
    field: 'headerLabel' | 'reference' | 'arabic' | 'terjuma' | 'note',
    value: string
  ) => {
    setEntries(prev =>
      prev.map(item => (item.id === id ? { ...item, [field]: value } : item))
    );
  };

  const handleResetEdits = () => {
    setEntries(ALRATV_ENTRIES.map(e => ({ ...e })));
    onShowToast?.('Restored original Alratv Quran e Maknoon text');
  };

  const handleDownloadDocx = async (filteredOnly = false) => {
    try {
      setIsExporting(true);
      const exportList = filteredOnly ? filteredEntries : entries;
      const blob = await generateAlratvDocxBlob({
        entries: exportList,
        palette,
        arabicSizePt,
        terjumaSizePt,
      });
      const filename = filteredOnly
        ? `Alratv-Quran-e-Maknoon-Filtered-${exportList.length}-${arabicSizePt}pt.docx`
        : `Alratv-Quran-e-Maknoon-FullWidth-${arabicSizePt}pt.docx`;
      saveAs(blob, filename);
      onShowToast?.(`Downloaded ${filename} (${exportList.length} framed entries)`);
    } catch (err) {
      console.error('Alratv DOCX export failed:', err);
      onShowToast?.('Failed to generate DOCX file');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyEntry = async (entry: AlratvEntry) => {
    const text = [
      `${entry.headerLabel}${entry.reference ? ` — ${entry.reference}` : ''}`,
      entry.arabic,
      entry.terjuma,
      entry.note || '',
    ]
      .filter(Boolean)
      .join('\n\n');
    await navigator.clipboard.writeText(text);
    setCopiedId(entry.id);
    onShowToast?.(`Copied Entry #${entry.id}`);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const previewArabicSize = `clamp(${Math.round(arabicSizePt * 0.72)}px, 4.1vw, ${Math.round(
    arabicSizePt * 1.45
  )}px)`;
  const previewTerjumaSize = `clamp(${Math.round(terjumaSizePt * 0.85)}px, 2vw, ${Math.round(
    terjumaSizePt * 1.3
  )}px)`;

  return (
    <div className="w-full max-w-7xl mx-auto px-2 sm:px-5 py-4 sm:py-6 space-y-5">
      {/* Studio Control Header */}
      <div className="bg-slate-800/75 border border-slate-700/80 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-3 mb-1">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>PDF Editor</span>
                </button>
              )}
              {onSwitchToDuaSaifi && (
                <>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={onSwitchToDuaSaifi}
                    className="text-xs font-medium text-slate-400 hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Switch to Dua-e-Saifi DOCX
                  </button>
                </>
              )}
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              {ALRATV_DOC_META.title} — Single Continuous Framed .DOCX
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="tabular-nums">{counts.total} Framed Entries</span>
              <span aria-hidden="true">·</span>
              <span>Single Continuous Frame (No Page System)</span>
              <span aria-hidden="true">·</span>
              <span>Full-Width {arabicSizePt}pt Arabic</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {onOpenOriginalPdf && (
              <button
                type="button"
                onClick={onOpenOriginalPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                <span>Inspect Source PDF</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleDownloadDocx(false)}
              disabled={isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>
                {isExporting
                  ? 'Building .DOCX...'
                  : `Download Single ${arabicSizePt}pt .DOCX (${counts.total})`}
              </span>
            </button>
          </div>
        </div>

        {/* Toolbar Row 1: Category Filter, View Mode, Color Palette */}
        <div className="mt-4 pt-4 border-t border-slate-700/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Kind Filter Segmented Control */}
            <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-700/80">
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  kindFilter === 'all'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All ({counts.total})
              </button>
              <button
                type="button"
                onClick={() => setKindFilter('hadith')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  kindFilter === 'hadith'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Hadith ({counts.hadith})
              </button>
              <button
                type="button"
                onClick={() => setKindFilter('surah')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  kindFilter === 'surah'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Surah / Ayat ({counts.surah})
              </button>
              <button
                type="button"
                onClick={() => setKindFilter('quote')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  kindFilter === 'quote'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Aqwal ({counts.quote})
              </button>
            </div>

            {/* Color Palette Selector */}
            <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-700/80">
              {(Object.keys(ALRATV_PALETTES) as AlratvPaletteId[]).map(pid => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setPalette(pid)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    palette === pid
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {pid === 'royal'
                    ? 'Royal Jewel'
                    : pid === 'emerald-gold'
                    ? 'Emerald & Gold'
                    : 'Vibrant'}
                </button>
              ))}
            </div>
          </div>

          {/* Search & Edit */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsEditMode(v => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                isEditMode
                  ? 'bg-amber-600/20 border-amber-500/60 text-amber-300'
                  : 'bg-slate-900 border-slate-700/80 text-slate-300 hover:text-white'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{isEditMode ? 'Editing On' : 'Edit Text'}</span>
            </button>

            {hasEdits && (
              <button
                type="button"
                onClick={handleResetEdits}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 border border-slate-700 text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}

            <div className="relative w-full sm:w-60">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search Surah, Hadith, Hindi..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* DOCX Font Size Controls & Filtered Export */}
        <div className="mt-3 pt-3 border-t border-slate-700/50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-4">
            <span>{activePalette.subtitle}</span>
            <label className="inline-flex items-center gap-2">
              <span>Arabic Size:</span>
              <select
                value={arabicSizePt}
                onChange={e => setArabicSizePt(Number(e.target.value))}
                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value={28}>28 pt</option>
                <option value={32}>32 pt</option>
                <option value={36}>36 pt</option>
                <option value={40}>40 pt (Full Width)</option>
                <option value={44}>44 pt</option>
                <option value={48}>48 pt</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-2">
              <span>Terjuma Size:</span>
              <select
                value={terjumaSizePt}
                onChange={e => setTerjumaSizePt(Number(e.target.value))}
                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value={14}>14 pt</option>
                <option value={16}>16 pt</option>
                <option value={18}>18 pt (Default)</option>
                <option value={20}>20 pt</option>
                <option value={22}>22 pt</option>
                <option value={24}>24 pt</option>
              </select>
            </label>
          </div>

          {(kindFilter !== 'all' || searchQuery.trim()) && filteredEntries.length > 0 && (
            <button
              type="button"
              onClick={() => handleDownloadDocx(true)}
              disabled={isExporting}
              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0"
            >
              Export Filtered Only ({filteredEntries.length} Frames) →
            </button>
          )}
        </div>
      </div>

      {/* Single Continuous Full-Width Archival Manuscript Preview */}
      {filteredEntries.length === 0 ? (
        <div className="bg-slate-800/50 border border-slate-700/70 rounded-2xl p-10 text-center space-y-2">
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-300">No matching Hadith or Ayat found</p>
          <p className="text-xs text-slate-400">
            Try clearing your search or switching back to All entries.
          </p>
        </div>
      ) : (
        <div className="w-full bg-[#FBF9F5] text-stone-900 rounded-md shadow-2xl p-2 sm:p-5 border border-stone-300">
          {/* Outer Ornamental Document Page Frame */}
          <div
            className="p-2 sm:p-4 space-y-5"
            style={{
              border: `4px double #${activePalette.styles.surah.frameBorder}`,
            }}
          >
            {/* Up Ornamental Banner Preview (No Book Title / Page Number) */}
            <div
              className="px-3 py-2 text-center"
              style={{
                backgroundColor: `#${activePalette.styles.surah.headerBg}`,
                borderTop: `3px solid #${activePalette.styles.surah.frameBorder}`,
                borderBottom: `2px double #${activePalette.styles.surah.innerDivider}`,
              }}
            >
              <p
                className="text-base sm:text-xl font-bold tracking-wider"
                style={{ color: `#${activePalette.styles.surah.frameBorder}` }}
              >
                ✦ ◈ ❖ ────────── ۞ ────────── ❖ ◈ ✦
              </p>
            </div>

            {/* Separate Full-Width Frame for Every Single Hadith, Surah, and Quote */}
            <div className="space-y-6">
              {filteredEntries.map(entry => {
                const st = activePalette.styles[entry.kind];
                const kindLabel =
                  entry.kind === 'hadith'
                    ? 'حَدِیثِ نَبَوِی ﷺ'
                    : entry.kind === 'surah'
                    ? 'آیَتِ قُرْآنِیَّہ'
                    : 'قَوْلِ مُبَارَک';
                const isUrdu = entry.terjumaScript === 'ur';

                return (
                  <article
                    key={entry.id}
                    className="w-full overflow-hidden"
                    style={{
                      border: `4px double #${st.frameBorder}`,
                    }}
                  >
                    {/* Row 1: Colorful Header & Reference Banner */}
                    <div
                      className="px-4 py-2.5 text-center relative"
                      style={{
                        backgroundColor: `#${st.headerBg}`,
                        borderBottom: `1px solid #${st.innerDivider}`,
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm sm:text-base font-semibold pr-8">
                        <span
                          className="tabular-nums"
                          style={{ color: `#${st.headerText}` }}
                        >
                          #{entry.id}
                        </span>
                        <span style={{ color: `#${st.innerDivider}` }} aria-hidden="true">
                          ·
                        </span>
                        <span
                          dir="rtl"
                          className="font-arabic-naskh font-bold"
                          style={{ color: `#${st.headerText}` }}
                        >
                          {kindLabel}
                        </span>
                        <span style={{ color: `#${st.innerDivider}` }} aria-hidden="true">
                          ·
                        </span>
                        {isEditMode ? (
                          <input
                            type="text"
                            dir="rtl"
                            value={entry.headerLabel}
                            onChange={e =>
                              handleUpdateEntry(entry.id, 'headerLabel', e.target.value)
                            }
                            className="font-arabic-naskh text-center bg-white border border-stone-300 rounded px-2 py-0.5 text-sm"
                            style={{ color: `#${st.headerText}` }}
                          />
                        ) : (
                          <span
                            dir="rtl"
                            className="font-arabic-naskh font-bold"
                            style={{ color: `#${st.headerText}` }}
                          >
                            {entry.headerLabel}
                          </span>
                        )}

                        {entry.reference && (
                          <>
                            <span style={{ color: `#${st.innerDivider}` }} aria-hidden="true">
                              |
                            </span>
                            {isEditMode ? (
                              <input
                                type="text"
                                value={entry.reference}
                                onChange={e =>
                                  handleUpdateEntry(entry.id, 'reference', e.target.value)
                                }
                                className="font-hindi-sans text-center bg-white border border-stone-300 rounded px-2 py-0.5 text-xs font-bold"
                                style={{ color: `#${st.refText}` }}
                              />
                            ) : (
                              <span
                                className="font-hindi-sans font-bold"
                                style={{ color: `#${st.refText}` }}
                              >
                                {entry.reference}
                              </span>
                            )}
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopyEntry(entry)}
                        title="Copy this entry"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded hover:bg-black/5 transition-colors text-stone-500 hover:text-stone-900"
                      >
                        {copiedId === entry.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {/* Row 2: Full-Width 40pt Arabic Hadith / Ayat */}
                    <div className="bg-white px-2 sm:px-5 py-5 text-center">
                      {isEditMode ? (
                        <textarea
                          dir="rtl"
                          rows={Math.min(7, Math.max(2, Math.ceil(entry.arabic.length / 55)))}
                          value={entry.arabic}
                          onChange={e => handleUpdateEntry(entry.id, 'arabic', e.target.value)}
                          className="w-full font-arabic-naskh font-bold text-center bg-amber-50/70 border border-amber-300 rounded p-2 focus:outline-none"
                          style={{
                            color: `#${st.arabicText}`,
                            fontSize: previewArabicSize,
                            lineHeight: 1.65,
                          }}
                        />
                      ) : (
                        <div
                          dir="rtl"
                          className="font-arabic-naskh font-bold text-center whitespace-pre-line select-text break-words"
                          style={{
                            color: `#${st.arabicText}`,
                            fontSize: previewArabicSize,
                            lineHeight: 1.75,
                          }}
                        >
                          {entry.arabic}
                        </div>
                      )}
                    </div>

                    {/* Row 3: Separate Framed Terjuma Compartment (Centered) */}
                    <div
                      className="px-3 sm:px-6 py-4 text-center space-y-2.5"
                      style={{
                        backgroundColor: `#${st.terjumaBg}`,
                        borderTop: `1px solid #${st.innerDivider}`,
                      }}
                    >
                      <div
                        className="text-sm sm:text-base font-bold tracking-wide"
                        style={{ color: `#${st.terjumaLabel}` }}
                      >
                        {isUrdu ? '✦ ترجمہ ✦' : '✦ तर्जुमा ✦'}
                      </div>

                      {isEditMode ? (
                        <textarea
                          dir={isUrdu ? 'rtl' : 'ltr'}
                          rows={Math.min(7, Math.max(2, Math.ceil(entry.terjuma.length / 75)))}
                          value={entry.terjuma}
                          onChange={e =>
                            handleUpdateEntry(entry.id, 'terjuma', e.target.value)
                          }
                          className={`w-full text-center bg-amber-50/70 border border-amber-300 rounded p-2 focus:outline-none ${
                            isUrdu ? 'font-urdu-nastaliq' : 'font-hindi-sans'
                          }`}
                          style={{
                            color: `#${st.terjumaText}`,
                            fontSize: previewTerjumaSize,
                            lineHeight: 1.7,
                          }}
                        />
                      ) : (
                        <div
                          dir={isUrdu ? 'rtl' : 'ltr'}
                          className={`text-center whitespace-pre-line select-text ${
                            isUrdu ? 'font-urdu-nastaliq' : 'font-hindi-sans'
                          }`}
                          style={{
                            color: `#${st.terjumaText}`,
                            fontSize: previewTerjumaSize,
                            lineHeight: isUrdu ? 2.1 : 1.75,
                          }}
                        >
                          {entry.terjuma}
                        </div>
                      )}

                      {(entry.note || isEditMode) && (
                        <div>
                          {isEditMode ? (
                            <input
                              type="text"
                              value={entry.note || ''}
                              onChange={e =>
                                handleUpdateEntry(entry.id, 'note', e.target.value)
                              }
                              placeholder="Optional note / tafseer..."
                              className="w-full font-hindi-sans text-center italic bg-white border border-stone-300 rounded px-2 py-1 text-sm"
                              style={{ color: `#${st.noteText}` }}
                            />
                          ) : (
                            <p
                              className="font-hindi-sans text-sm sm:text-base italic leading-relaxed select-text"
                              style={{ color: `#${st.noteText}` }}
                            >
                              {entry.note}
                            </p>
                          )}
                        </div>
                      )}

                      {entry.reference && (
                        <div className="pt-1 text-sm sm:text-base font-hindi-sans">
                          <span className="font-semibold" style={{ color: `#${st.headerText}` }}>
                            हवाला / सन्दर्भ:{' '}
                          </span>
                          <span className="font-bold" style={{ color: `#${st.refText}` }}>
                            {entry.reference}
                          </span>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Down Ornamental Banner Preview (No Book Title / Page Number) */}
            <div
              className="px-3 py-2 text-center"
              style={{
                backgroundColor: `#${activePalette.styles.surah.terjumaBg}`,
                borderTop: `2px double #${activePalette.styles.surah.innerDivider}`,
                borderBottom: `3px solid #${activePalette.styles.surah.frameBorder}`,
              }}
            >
              <p
                className="text-base sm:text-xl font-bold tracking-wider"
                style={{ color: `#${activePalette.styles.surah.frameBorder}` }}
              >
                ❖ ────────── ✦ ◈ ✦ ────────── ❖
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
