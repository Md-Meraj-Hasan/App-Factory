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
  QaseedaEntry,
  RUKHSAR_BOOK_META,
  RUKHSAR_QASEEDAS,
} from '../data/rukhsarERiaz';
import {
  RUKHSAR_PALETTES,
  RukhsarFontPreset,
  RukhsarPaletteId,
  generateRukhsarDocxBlob,
  getThemeForQaseeda,
} from '../services/rukhsarDocx';

interface RukhsarDocxStudioProps {
  onBack?: () => void;
  onOpenOriginalPdf?: () => void;
  onShowToast?: (msg: string) => void;
}

function toUrduDigits(val: string | number): string {
  const digits = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(val).replace(/\d/g, d => digits[Number(d)]);
}

export const RukhsarDocxStudio: React.FC<RukhsarDocxStudioProps> = ({
  onBack,
  onOpenOriginalPdf,
  onShowToast,
}) => {
  const [qaseedas, setQaseedas] = useState<QaseedaEntry[]>(() =>
    RUKHSAR_QASEEDAS.map(q => ({
      ...q,
      lines: q.lines.map(l => ({ ...l })),
    }))
  );
  const [palette, setPalette] = useState<RukhsarPaletteId>('royal-multi');
  const [fontPreset, setFontPreset] = useState<RukhsarFontPreset>('nastaleeq');
  const [poetrySizePt, setPoetrySizePt] = useState<number>(28);
  const [titleSizePt, setTitleSizePt] = useState<number>(34);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [copiedNum, setCopiedNum] = useState<string | null>(null);

  const hasEdits = useMemo(
    () => JSON.stringify(qaseedas) !== JSON.stringify(RUKHSAR_QASEEDAS),
    [qaseedas]
  );

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return qaseedas;
    return qaseedas.filter(item => {
      return (
        item.title.toLowerCase().includes(q) ||
        item.number.toLowerCase() === q ||
        (item.subtitle && item.subtitle.toLowerCase().includes(q)) ||
        (item.colophon && item.colophon.toLowerCase().includes(q)) ||
        item.lines.some(l => l.text.toLowerCase().includes(q))
      );
    });
  }, [qaseedas, searchQuery]);

  const primaryTheme = getThemeForQaseeda(palette, 0);

  const handleUpdateTitle = (qNumber: string, value: string) => {
    setQaseedas(prev =>
      prev.map(q => (q.number === qNumber ? { ...q, title: value } : q))
    );
  };

  const handleUpdateLine = (qNumber: string, lineIdx: number, value: string) => {
    setQaseedas(prev =>
      prev.map(q => {
        if (q.number !== qNumber) return q;
        const nextLines = q.lines.map((l, idx) =>
          idx === lineIdx ? { ...l, text: value } : l
        );
        return { ...q, lines: nextLines };
      })
    );
  };

  const handleUpdateColophon = (qNumber: string, value: string) => {
    setQaseedas(prev =>
      prev.map(q => (q.number === qNumber ? { ...q, colophon: value } : q))
    );
  };

  const handleResetEdits = () => {
    setQaseedas(
      RUKHSAR_QASEEDAS.map(q => ({
        ...q,
        lines: q.lines.map(l => ({ ...l })),
      }))
    );
    onShowToast?.('Restored original Rukhsar-e-Riaz text');
  };

  const handleDownloadDocx = async (filteredOnly = false) => {
    try {
      setIsExporting(true);
      const exportList = filteredOnly ? filteredList : qaseedas;
      const blob = await generateRukhsarDocxBlob({
        qaseedas: exportList,
        palette,
        fontPreset,
        poetrySizePt,
        titleSizePt,
      });
      const filename = filteredOnly
        ? `Rukhsar-e-Riaz-Selected-${exportList.length}.docx`
        : 'Rukhsar-e-Riaz-Qaseedas-Framed-Colorful.docx';
      saveAs(blob, filename);
      onShowToast?.(`Downloaded ${filename} (${exportList.length} Qaseedas)`);
    } catch (err) {
      console.error('Rukhsar DOCX export failed:', err);
      onShowToast?.('Failed to generate DOCX file');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyQaseeda = async (q: QaseedaEntry) => {
    const text = [
      `قصیدہ نمبر ${toUrduDigits(q.number)} — ${q.title}`,
      q.subtitle || '',
      q.refrainBanner || '',
      ...q.lines.map(l => l.text),
      q.colophon || '',
    ]
      .filter(Boolean)
      .join('\n');
    await navigator.clipboard.writeText(text);
    setCopiedNum(q.number);
    onShowToast?.(`Copied Qaseeda #${q.number} (${q.title})`);
    setTimeout(() => setCopiedNum(null), 1800);
  };

  const fontPreviewClass =
    fontPreset === 'nastaleeq' ? 'font-urdu-nastaliq' : 'font-arabic-naskh';

  const poetryMinPx = Math.round(poetrySizePt * 0.88);
  const poetryMaxPx = Math.round(
    poetrySizePt * (fontPreset === 'nastaleeq' ? 1.55 : 1.4)
  );
  const previewPoetryFontSize = `clamp(${poetryMinPx}px, 3.4vw, ${poetryMaxPx}px)`;

  const titleMinPx = Math.round(titleSizePt * 0.85);
  const titleMaxPx = Math.round(
    titleSizePt * (fontPreset === 'nastaleeq' ? 1.5 : 1.38)
  );
  const previewTitleFontSize = `clamp(${titleMinPx}px, 3.9vw, ${titleMaxPx}px)`;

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
              Rukhsar-e-Riaz — Single Continuous Framed .DOCX
            </h1>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{RUKHSAR_BOOK_META.authorEnglish}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{qaseedas.length} Framed Qaseedas</span>
              <span aria-hidden="true">·</span>
              <span>Single Continuous Flow (No Page System)</span>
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
                  : `Download Single .DOCX (${qaseedas.length} Qaseedas)`}
              </span>
            </button>
          </div>
        </div>

        {/* Toolbar Row 1: Palette, Font Style, Search, Edit */}
        <div className="mt-4 pt-4 border-t border-slate-700/70 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">

            {/* Color Palette Selector */}
            <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-700/80">
              {(Object.keys(RUKHSAR_PALETTES) as RukhsarPaletteId[]).map(pid => (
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
                  {RUKHSAR_PALETTES[pid].name}
                </button>
              ))}
            </div>

            {/* Urdu Font Preset */}
            <div className="flex items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-700/80">
              <button
                type="button"
                onClick={() => setFontPreset('nastaleeq')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  fontPreset === 'nastaleeq'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Nastaleeq
              </button>
              <button
                type="button"
                onClick={() => setFontPreset('naskh')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  fontPreset === 'naskh'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Traditional Naskh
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

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search title, sher, or #..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* Toolbar Row 2: Readable Size & Page Break Controls */}
        <div className="mt-3 pt-3 border-t border-slate-700/50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2">
              <span>Poetry Size:</span>
              <select
                value={poetrySizePt}
                onChange={e => setPoetrySizePt(Number(e.target.value))}
                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value={22}>22 pt (Medium)</option>
                <option value={26}>26 pt (Large)</option>
                <option value={28}>28 pt (Full-Width Default)</option>
                <option value={32}>32 pt (Extra Large)</option>
                <option value={36}>36 pt (Maximum Vision)</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-2">
              <span>Title Size:</span>
              <select
                value={titleSizePt}
                onChange={e => setTitleSizePt(Number(e.target.value))}
                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value={28}>28 pt</option>
                <option value={32}>32 pt</option>
                <option value={34}>34 pt (Default)</option>
                <option value={38}>38 pt</option>
                <option value={42}>42 pt</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-2">
              <span>Jump to Qaseeda:</span>
              <select
                defaultValue=""
                onChange={e => {
                  const num = e.target.value;
                  if (!num) return;
                  const el = document.getElementById(`rukhsar-qaseeda-${num}`);
                  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-white max-w-[240px] focus:outline-none focus:border-emerald-500"
              >
                <option value="">Select Qaseeda...</option>
                {qaseedas.map(q => (
                  <option key={q.number} value={q.number}>
                    #{q.number} — {q.title}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {searchQuery.trim() && filteredList.length > 0 && (
            <button
              type="button"
              onClick={() => handleDownloadDocx(true)}
              disabled={isExporting}
              className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap"
            >
              Export Filtered Only ({filteredList.length}) →
            </button>
          )}
        </div>
      </div>

      {/* Single Continuous Full-Width Archival Manuscript Preview */}
      {filteredList.length === 0 ? (
        <div className="bg-slate-800/50 border border-slate-700/70 rounded-2xl p-10 text-center space-y-2">
          <Layers className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-300">
            No matching Qaseeda found
          </p>
          <p className="text-xs text-slate-400">
            Try clearing your search or entering a Qaseeda number (1–82).
          </p>
        </div>
      ) : (
        <div className="w-full bg-[#FBF9F5] text-stone-900 rounded-md shadow-2xl p-2 sm:p-4 border border-stone-300">
          {/* Outer Page Double Frame */}
          <div
            className="p-2 sm:p-4 space-y-5"
            style={{ border: `4px double #${primaryTheme.frameBorder}` }}
          >
            {/* UP-SIDE PAGE ORNAMENTAL DESIGN (No Book Title / Page Number) */}
            <div
              className="px-3 py-2 text-center"
              style={{
                backgroundColor: `#${primaryTheme.headerBg}`,
                borderTop: `4px solid #${primaryTheme.frameBorder}`,
                borderBottom: `3px double #${primaryTheme.innerAccent}`,
                borderLeft: `1px solid #${primaryTheme.frameBorder}`,
                borderRight: `1px solid #${primaryTheme.frameBorder}`,
              }}
            >
              <p
                className="text-base sm:text-xl font-bold tracking-wider"
                style={{ color: `#${primaryTheme.frameBorder}` }}
              >
                ✦ ◈ ❖ ────────── ۞ ────────── ❖ ◈ ✦
              </p>
            </div>

            {/* SEPARATE FULL-WIDTH COLORFUL FRAME FOR EVERY QASEEDA */}
            <div className="space-y-7">
              {filteredList.map((qaseeda, idx) => {
                const theme = getThemeForQaseeda(
                  palette,
                  qaseeda.accentIndex ?? idx
                );

                return (
                  <article
                    id={`rukhsar-qaseeda-${qaseeda.number}`}
                    key={qaseeda.number}
                    className="w-full overflow-hidden scroll-mt-4"
                    style={{ border: `4px double #${theme.frameBorder}` }}
                  >
                    {/* 1. UP-SIDE TOP COLORFUL ACCENT BAR */}
                    <div
                      className="px-10 py-2 text-center relative"
                      style={{ backgroundColor: `#${theme.frameBorder}` }}
                    >
                      <p
                        dir="rtl"
                        className={`${fontPreviewClass} text-base sm:text-xl font-bold text-amber-100`}
                      >
                        ✦ ◈ قصیدہ نمبر {toUrduDigits(qaseeda.number)} ◈ ✦
                      </p>

                      <button
                        type="button"
                        onClick={() => handleCopyQaseeda(qaseeda)}
                        title="Copy Qaseeda text"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded hover:bg-white/15 transition-colors text-amber-100"
                      >
                        {copiedNum === qaseeda.number ? (
                          <Check className="w-4 h-4 text-emerald-300" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    {/* 2. FRAMED TITLE HEADER */}
                    <div
                      className="px-3 sm:px-6 py-4 text-center space-y-2"
                      style={{
                        backgroundColor: `#${theme.headerBg}`,
                        borderBottom: `3px double #${theme.innerAccent}`,
                      }}
                    >
                      {isEditMode ? (
                        <input
                          type="text"
                          dir="rtl"
                          value={qaseeda.title}
                          onChange={e =>
                            handleUpdateTitle(qaseeda.number, e.target.value)
                          }
                          className={`w-full text-center font-bold bg-white border border-stone-300 rounded px-3 py-2 ${fontPreviewClass}`}
                          style={{
                            color: `#${theme.titleText}`,
                            fontSize: previewTitleFontSize,
                          }}
                        />
                      ) : (
                        <h3
                          dir="rtl"
                          className={`${fontPreviewClass} font-bold leading-snug select-text`}
                          style={{
                            color: `#${theme.titleText}`,
                            fontSize: previewTitleFontSize,
                          }}
                        >
                          ۞ {qaseeda.title} ۞
                        </h3>
                      )}

                      {qaseeda.subtitle && (
                        <p
                          dir="rtl"
                          className={`${fontPreviewClass} text-lg sm:text-2xl font-bold`}
                          style={{ color: `#${theme.subtitleText}` }}
                        >
                          {qaseeda.subtitle}
                        </p>
                      )}

                      {qaseeda.refrainBanner && (
                        <p
                          dir="rtl"
                          className={`${fontPreviewClass} font-bold pt-1`}
                          style={{
                            color: `#${theme.refrainText}`,
                            fontSize: previewPoetryFontSize,
                          }}
                        >
                          {qaseeda.refrainBanner}
                        </p>
                      )}
                    </div>

                    {/* 3. READABLE FULL-WIDTH POETRY LINES */}
                    <div className="bg-white divide-y divide-stone-100">
                      {qaseeda.lines.map((line, lIdx) => {
                        const isSpecial = Boolean(line.isRefrain || line.isHeading);
                        const coupletIndex = Math.floor(lIdx / 2);
                        const rowBg = isSpecial
                          ? `#${theme.headerBg}`
                          : coupletIndex % 2 === 1
                          ? `#${theme.coupletAltBg}`
                          : '#FFFFFF';
                        const lineColor = line.isHeading
                          ? `#${theme.headerBadgeText}`
                          : line.isRefrain
                          ? `#${theme.refrainText}`
                          : `#${theme.bodyText}`;

                        return (
                          <div
                            key={lIdx}
                            className="px-2 sm:px-5 py-2.5 text-center"
                            style={{ backgroundColor: rowBg }}
                          >
                            {isEditMode ? (
                              <input
                                type="text"
                                dir="rtl"
                                value={line.text}
                                onChange={e =>
                                  handleUpdateLine(
                                    qaseeda.number,
                                    lIdx,
                                    e.target.value
                                  )
                                }
                                className={`w-full text-center bg-amber-50/80 border border-amber-300 rounded px-3 py-1.5 focus:outline-none ${fontPreviewClass}`}
                                style={{
                                  color: lineColor,
                                  fontSize: previewPoetryFontSize,
                                }}
                              />
                            ) : (
                              <p
                                dir="rtl"
                                className={`${fontPreviewClass} text-center select-text font-semibold ${
                                  isSpecial ? 'font-bold' : ''
                                }`}
                                style={{
                                  color: lineColor,
                                  fontSize: previewPoetryFontSize,
                                  lineHeight: fontPreset === 'nastaleeq' ? 2.25 : 1.85,
                                }}
                              >
                                {line.text}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* 4. DOWN-SIDE ORNAMENTAL COLOPHON & FOOTER */}
                    <div
                      className="px-3 py-2.5 text-center"
                      style={{
                        backgroundColor: `#${theme.colophonBg}`,
                        borderTop: `3px double #${theme.innerAccent}`,
                      }}
                    >
                      {isEditMode ? (
                        <input
                          type="text"
                          dir="rtl"
                          value={qaseeda.colophon || ''}
                          placeholder="Optional date / location colophon..."
                          onChange={e =>
                            handleUpdateColophon(qaseeda.number, e.target.value)
                          }
                          className={`w-full text-center bg-white border border-stone-300 rounded px-2 py-1.5 text-base ${fontPreviewClass}`}
                          style={{ color: `#${theme.colophonText}` }}
                        />
                      ) : (
                        <p
                          dir="rtl"
                          className={`${fontPreviewClass} text-base sm:text-xl font-bold`}
                          style={{ color: `#${theme.colophonText}` }}
                        >
                          {qaseeda.colophon
                            ? `❖ ${qaseeda.colophon} ❖`
                            : '❖ ────── ✦ ◈ ✦ ────── ❖'}
                        </p>
                      )}
                    </div>

                    {/* 5. BOTTOM JEWEL ACCENT BAR */}
                    <div
                      className="py-1.5 text-center text-sm text-amber-100"
                      style={{ backgroundColor: `#${theme.frameBorder}` }}
                    >
                      ✦ ◈ ✦
                    </div>
                  </article>
                );
              })}
            </div>

            {/* DOWN-SIDE PAGE ORNAMENTAL DESIGN (No Book Title / Page Number) */}
            <div
              className="px-3 py-2 text-center"
              style={{
                backgroundColor: `#${primaryTheme.colophonBg}`,
                borderTop: `3px double #${primaryTheme.innerAccent}`,
                borderBottom: `4px solid #${primaryTheme.frameBorder}`,
                borderLeft: `1px solid #${primaryTheme.frameBorder}`,
                borderRight: `1px solid #${primaryTheme.frameBorder}`,
              }}
            >
              <p
                className="text-base sm:text-xl font-bold tracking-wider"
                style={{ color: `#${primaryTheme.frameBorder}` }}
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
