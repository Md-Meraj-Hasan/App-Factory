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
import { DUA_SAIFI_19_PAGES, DuaLine } from '../data/duaSaifi';
import {
  DUA_SAIFI_PALETTES,
  DocxFontPreset,
  DuaPaletteId,
  generateDuaSaifiDocxBlob,
} from '../services/duaSaifiDocx';

interface DuaSaifiDocxStudioProps {
  onBack?: () => void;
  onOpenOriginalPdf?: () => void;
  onShowToast?: (msg: string) => void;
}

const INITIAL_LINES: DuaLine[] = DUA_SAIFI_19_PAGES.flatMap(p =>
  p.lines.map(l => ({ ...l }))
);

export const DuaSaifiDocxStudio: React.FC<DuaSaifiDocxStudioProps> = ({
  onBack,
  onOpenOriginalPdf,
  onShowToast,
}) => {
  const [lines, setLines] = useState<DuaLine[]>(() =>
    INITIAL_LINES.map(l => ({ ...l }))
  );
  const [palette, setPalette] = useState<DuaPaletteId>('emerald-gold');
  const [fontPreset, setFontPreset] = useState<DocxFontPreset>('traditional');
  const [arabicFontSizePt, setArabicFontSizePt] = useState<number>(40);
  const [titleSizePt, setTitleSizePt] = useState<number>(44);

  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [copiedAll, setCopiedAll] = useState<boolean>(false);

  const theme = DUA_SAIFI_PALETTES[palette] || DUA_SAIFI_PALETTES['emerald-gold'];

  const hasEdits = useMemo(() => {
    return JSON.stringify(lines) !== JSON.stringify(INITIAL_LINES);
  }, [lines]);

  const indexedLines = useMemo(() => {
    const q = searchQuery.trim();
    const mapped = lines.map((line, index) => ({ line, index }));
    if (!q) return mapped;
    return mapped.filter(item => item.line.arabic.includes(q));
  }, [lines, searchQuery]);

  const handleUpdateArabicLine = (index: number, value: string) => {
    setLines(prev =>
      prev.map((line, idx) => (idx === index ? { ...line, arabic: value } : line))
    );
  };

  const handleResetEdits = () => {
    setLines(INITIAL_LINES.map(l => ({ ...l })));
    onShowToast?.('Restored original Arabic text and aerab');
  };

  const handleDownloadDocx = async () => {
    try {
      setIsExporting(true);
      const blob = await generateDuaSaifiDocxBlob({
        fontPreset,
        palette,
        arabicFontSizePt,
        titleSizePt,
        lines,
      });
      const filename = 'Dua-e-Saifi-Arabic-FullWidth-Framed.docx';
      saveAs(blob, filename);
      onShowToast?.(`Downloaded ${filename}`);
    } catch (err) {
      console.error('DOCX export failed:', err);
      onShowToast?.('Failed to generate DOCX file');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyAll = async () => {
    const text = ['دُعَائے سَیْفِیْ', ...lines.map(l => l.arabic)].join('\n');
    await navigator.clipboard.writeText(text);
    setCopiedAll(true);
    onShowToast?.('Copied complete Dua-e-Saifi Arabic text');
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const previewArabicSize = `clamp(${Math.round(arabicFontSizePt * 0.72)}px, 4.4vw, ${Math.round(
    arabicFontSizePt * 1.55
  )}px)`;
  const previewTitleSize = `clamp(${Math.round(titleSizePt * 0.75)}px, 4.8vw, ${Math.round(
    titleSizePt * 1.5
  )}px)`;

  return (
    <div className="w-full max-w-7xl mx-auto px-2 sm:px-5 py-4 sm:py-6 space-y-5">
      {/* Studio Control Header */}
      <div className="bg-slate-800/75 border border-slate-700/80 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors mb-1 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to PDF Tools</span>
              </button>
            )}
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Dua-e-Saifi — Single Continuous Framed Arabic .DOCX
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="tabular-nums">{lines.length} Arabic Lines with Full Aerab</span>
              <span aria-hidden="true">·</span>
              <span>Single Continuous Frame (No Page System)</span>
              <span aria-hidden="true">·</span>
              <span>Up &amp; Down Ornamental Design</span>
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
              onClick={handleDownloadDocx}
              disabled={isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>
                {isExporting ? 'Building .DOCX...' : 'Download Single Arabic .DOCX'}
              </span>
            </button>
          </div>
        </div>

        {/* Toolbar Row 1: Palette, Font, Edit, Search */}
        <div className="mt-4 pt-4 border-t border-slate-700/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Color Palette */}
            <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-700/80">
              {(Object.keys(DUA_SAIFI_PALETTES) as DuaPaletteId[]).map(pid => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setPalette(pid)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    palette === pid
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {DUA_SAIFI_PALETTES[pid].name}
                </button>
              ))}
            </div>

            {/* Arabic Font Style */}
            <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-700/80">
              <button
                type="button"
                onClick={() => setFontPreset('traditional')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  fontPreset === 'traditional'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Traditional Arabic
              </button>
              <button
                type="button"
                onClick={() => setFontPreset('amiri')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  fontPreset === 'amiri'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Amiri Naskh
              </button>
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
              <span>{isEditMode ? 'Editing On' : 'Edit Arabic / Aerab'}</span>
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
                placeholder="Search Arabic line..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* Toolbar Row 2: Large Readable Size Controls */}
        <div className="mt-3 pt-3 border-t border-slate-700/50 flex flex-wrap items-center gap-4 text-xs text-slate-400">
          <label className="inline-flex items-center gap-2">
            <span>Arabic Text Size:</span>
            <select
              value={arabicFontSizePt}
              onChange={e => setArabicFontSizePt(Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
            >
              <option value={32}>32 pt (Large)</option>
              <option value={36}>36 pt (Extra Large)</option>
              <option value={40}>40 pt (Full-Width Default)</option>
              <option value={44}>44 pt (Jumbo Full-Width)</option>
              <option value={48}>48 pt (Maximum Vision)</option>
            </select>
          </label>

          <label className="inline-flex items-center gap-2">
            <span>Title Size:</span>
            <select
              value={titleSizePt}
              onChange={e => setTitleSizePt(Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
            >
              <option value={34}>34 pt</option>
              <option value={38}>38 pt</option>
              <option value={44}>44 pt (Default)</option>
              <option value={48}>48 pt</option>
              <option value={52}>52 pt</option>
            </select>
          </label>
        </div>
      </div>

      {/* Single Continuous Full-Width Archival Manuscript Preview */}
      {indexedLines.length === 0 ? (
        <div className="bg-slate-800/50 border border-slate-700/70 rounded-2xl p-10 text-center space-y-2">
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-300">No matching Arabic text found</p>
          <p className="text-xs text-slate-400">Try clearing your search query.</p>
        </div>
      ) : (
        <div className="w-full bg-[#FBF9F5] text-stone-900 rounded-md shadow-2xl p-2 sm:p-4 border border-stone-300">
          {/* Outer Double Frame */}
          <div
            className="p-2 sm:p-4 space-y-5"
            style={{ border: `4px double #${theme.frameBorder}` }}
          >
            {/* UP-SIDE ORNAMENTAL DESIGN (No Title / No Page Number) */}
            <div
              className="px-3 py-2 text-center"
              style={{
                backgroundColor: `#${theme.headerBg}`,
                borderTop: `4px solid #${theme.frameBorder}`,
                borderBottom: `3px double #${theme.innerAccent}`,
                borderLeft: `1px solid #${theme.frameBorder}`,
                borderRight: `1px solid #${theme.frameBorder}`,
              }}
            >
              <p
                className="text-base sm:text-xl font-bold tracking-wider"
                style={{ color: `#${theme.frameBorder}` }}
              >
                ✦ ◈ ❖ ────────── ۞ ────────── ❖ ◈ ✦
              </p>
            </div>

            {/* SINGLE CONTINUOUS FRAMED DUA-E-SAIFI */}
            <article
              className="w-full overflow-hidden"
              style={{ border: `4px double #${theme.frameBorder}` }}
            >
              {/* Top Bismillah Jewel Bar */}
              <div
                className="px-10 py-2.5 text-center relative"
                style={{ backgroundColor: `#${theme.frameBorder}` }}
              >
                <p
                  dir="rtl"
                  className="font-arabic-naskh text-xl sm:text-3xl font-bold text-amber-100"
                >
                  ✦ ◈ ❖ بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ ❖ ◈ ✦
                </p>
                <button
                  type="button"
                  onClick={handleCopyAll}
                  title="Copy complete Arabic text"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded hover:bg-white/15 transition-colors text-amber-100"
                >
                  {copiedAll ? (
                    <Check className="w-4 h-4 text-emerald-300" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>

              {/* Framed Title Row (Once at start) */}
              <div
                className="px-4 sm:px-8 py-5 text-center"
                style={{
                  backgroundColor: `#${theme.headerBg}`,
                  borderBottom: `3px double #${theme.innerAccent}`,
                }}
              >
                <h2
                  dir="rtl"
                  className="font-arabic-naskh font-bold leading-snug"
                  style={{
                    color: `#${theme.titleText}`,
                    fontSize: previewTitleSize,
                  }}
                >
                  ۞ دُعَائے سَیْفِیْ ۞
                </h2>
              </div>

              {/* Continuous Centered Arabic Lines */}
              <div className="bg-white divide-y divide-stone-200">
                {indexedLines.map(({ line, index }, displayIdx) => {
                  const rowBg = displayIdx % 2 === 1 ? `#${theme.altBg}` : '#FFFFFF';
                  return (
                    <div
                      key={index}
                      className="px-8 sm:px-14 py-3.5 text-center"
                      style={{ backgroundColor: rowBg }}
                    >
                      {isEditMode ? (
                        <input
                          type="text"
                          dir="rtl"
                          value={line.arabic}
                          onChange={e => handleUpdateArabicLine(index, e.target.value)}
                          className="w-full text-center font-arabic-naskh font-bold bg-amber-50 border border-amber-300 rounded px-3 py-1.5"
                          style={{
                            color: `#${theme.arabicText}`,
                            fontSize: previewArabicSize,
                          }}
                        />
                      ) : (
                        <p
                          dir="rtl"
                          className="font-arabic-naskh font-bold text-center select-text"
                          style={{
                            color: `#${theme.arabicText}`,
                            fontSize: previewArabicSize,
                            lineHeight: 1.75,
                          }}
                        >
                          {line.arabic.trim()}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Bottom Closing Ornamental Strip */}
              <div
                className="px-3 py-2 text-center"
                style={{
                  backgroundColor: `#${theme.colophonBg}`,
                  borderTop: `3px double #${theme.innerAccent}`,
                }}
              >
                <p
                  className="text-base sm:text-xl font-bold tracking-wider"
                  style={{ color: `#${theme.colophonText}` }}
                >
                  ❖ ────── ✦ ◈ ✦ ────── ❖
                </p>
              </div>

              {/* Bottom Jewel Accent Bar */}
              <div
                className="py-1.5 text-center text-sm text-amber-100"
                style={{ backgroundColor: `#${theme.frameBorder}` }}
              >
                ✦ ◈ ✦
              </div>
            </article>

            {/* DOWN-SIDE ORNAMENTAL DESIGN (No Title / No Page Number) */}
            <div
              className="px-3 py-2 text-center"
              style={{
                backgroundColor: `#${theme.colophonBg}`,
                borderTop: `3px double #${theme.innerAccent}`,
                borderBottom: `4px solid #${theme.frameBorder}`,
                borderLeft: `1px solid #${theme.frameBorder}`,
                borderRight: `1px solid #${theme.frameBorder}`,
              }}
            >
              <p
                className="text-base sm:text-xl font-bold tracking-wider"
                style={{ color: `#${theme.frameBorder}` }}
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
