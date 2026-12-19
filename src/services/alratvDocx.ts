import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageBorderDisplay,
  PageBorderOffsetFrom,
  PageBorderZOrder,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { ALRATV_ENTRIES, AlratvEntry, AlratvEntryKind } from '../data/alratv';

export type AlratvPaletteId = 'royal' | 'emerald-gold' | 'crimson-sapphire';

export interface AlratvDocxOptions {
  entries?: AlratvEntry[];
  palette?: AlratvPaletteId;
  arabicSizePt?: number;
  terjumaSizePt?: number;
}

export interface KindStyle {
  frameBorder: string;
  innerDivider: string;
  headerBg: string;
  headerText: string;
  arabicText: string;
  refText: string;
  terjumaBg: string;
  terjumaLabel: string;
  terjumaText: string;
  noteText: string;
}

const PRINTABLE_WIDTH_TWIPS = 11266; // A4 11906 - (320 + 320)

export const ALRATV_PALETTES: Record<
  AlratvPaletteId,
  { name: string; subtitle: string; styles: Record<AlratvEntryKind, KindStyle> }
> = {
  royal: {
    name: 'Royal Jewel (Default)',
    subtitle: 'Sapphire Hadith · Emerald Surah · Crimson & Gold References',
    styles: {
      hadith: {
        frameBorder: '1D4ED8',
        innerDivider: '93C5FD',
        headerBg: 'EFF6FF',
        headerText: '1E3A8A',
        arabicText: '1E40AF',
        refText: 'BE123C',
        terjumaBg: 'F8FAFC',
        terjumaLabel: 'B45309',
        terjumaText: '0F172A',
        noteText: '475569',
      },
      surah: {
        frameBorder: '047857',
        innerDivider: '6EE7B7',
        headerBg: 'ECFDF5',
        headerText: '065F46',
        arabicText: '065F46',
        refText: 'B45309',
        terjumaBg: 'FFFDF5',
        terjumaLabel: '047857',
        terjumaText: '1C1917',
        noteText: '57534E',
      },
      quote: {
        frameBorder: '6D28D9',
        innerDivider: 'C4B5FD',
        headerBg: 'F5F3FF',
        headerText: '5B21B6',
        arabicText: '5B21B6',
        refText: '0F766E',
        terjumaBg: 'FAF8FF',
        terjumaLabel: 'B45309',
        terjumaText: '1E1B4B',
        noteText: '4C1D95',
      },
    },
  },
  'emerald-gold': {
    name: 'Emerald & Gold Manuscript',
    subtitle: 'Teal Hadith · Forest Surah · Burnished Gold References',
    styles: {
      hadith: {
        frameBorder: '0F766E',
        innerDivider: '5EEAD4',
        headerBg: 'F0FDFA',
        headerText: '115E59',
        arabicText: '0F766E',
        refText: 'B45309',
        terjumaBg: 'FAFAF9',
        terjumaLabel: '0F766E',
        terjumaText: '1C1917',
        noteText: '57534E',
      },
      surah: {
        frameBorder: '15803D',
        innerDivider: '86EFAC',
        headerBg: 'F0FDF4',
        headerText: '14532D',
        arabicText: '166534',
        refText: '9A3412',
        terjumaBg: 'FEFCE8',
        terjumaLabel: 'A16207',
        terjumaText: '1C1917',
        noteText: '57534E',
      },
      quote: {
        frameBorder: '92400E',
        innerDivider: 'FCD34D',
        headerBg: 'FFFBEB',
        headerText: '78350F',
        arabicText: '92400E',
        refText: '1E3A8A',
        terjumaBg: 'FFFDF7',
        terjumaLabel: 'B45309',
        terjumaText: '292524',
        noteText: '57534E',
      },
    },
  },
  'crimson-sapphire': {
    name: 'Vibrant Illumination',
    subtitle: 'Indigo Hadith · Ruby Surah · Deep Teal References',
    styles: {
      hadith: {
        frameBorder: '3730A3',
        innerDivider: 'A5B4FC',
        headerBg: 'EEF2FF',
        headerText: '312E81',
        arabicText: '3730A3',
        refText: '047857',
        terjumaBg: 'F8FAFC',
        terjumaLabel: '4338CA',
        terjumaText: '0F172A',
        noteText: '475569',
      },
      surah: {
        frameBorder: '9F1239',
        innerDivider: 'FDA4AF',
        headerBg: 'FFF1F2',
        headerText: '881337',
        arabicText: '9F1239',
        refText: '0F766E',
        terjumaBg: 'FFFDF9',
        terjumaLabel: 'BE123C',
        terjumaText: '1C1917',
        noteText: '57534E',
      },
      quote: {
        frameBorder: '0369A1',
        innerDivider: '7DD3FC',
        headerBg: 'F0F9FF',
        headerText: '075985',
        arabicText: '0369A1',
        refText: '9333EA',
        terjumaBg: 'F8FAFC',
        terjumaLabel: '0284C7',
        terjumaText: '0F172A',
        noteText: '475569',
      },
    },
  },
};

function makeFontSpec(fontName: string, isRtl = false) {
  return {
    ascii: fontName,
    hAnsi: fontName,
    cs: fontName,
    eastAsia: fontName,
    hint: isRtl ? ('cs' as const) : ('default' as const),
  };
}

function buildTopBannerHeader(paletteId: AlratvPaletteId): Header {
  const surahStyle = ALRATV_PALETTES[paletteId].styles.surah;

  return new Header({
    children: [
      new Table({
        width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [PRINTABLE_WIDTH_TWIPS],
        alignment: AlignmentType.CENTER,
        borders: {
          top: { style: BorderStyle.THICK, size: 12, color: surahStyle.frameBorder },
          bottom: { style: BorderStyle.DOUBLE, size: 8, color: surahStyle.innerDivider },
          left: { style: BorderStyle.SINGLE, size: 6, color: surahStyle.frameBorder },
          right: { style: BorderStyle.SINGLE, size: 6, color: surahStyle.frameBorder },
          insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                shading: {
                  type: ShadingType.CLEAR,
                  color: 'auto',
                  fill: surahStyle.headerBg,
                },
                margins: { top: 45, bottom: 45, left: 240, right: 240 },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 0, after: 0 },
                    children: [
                      new TextRun({
                        text: '✦ ◈ ❖ ────────────  ۞  ──────────── ❖ ◈ ✦',
                        font: makeFontSpec('Segoe UI Symbol'),
                        size: 20,
                        color: surahStyle.frameBorder,
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

function buildBottomBannerFooter(paletteId: AlratvPaletteId): Footer {
  const surahStyle = ALRATV_PALETTES[paletteId].styles.surah;

  return new Footer({
    children: [
      new Table({
        width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [PRINTABLE_WIDTH_TWIPS],
        alignment: AlignmentType.CENTER,
        borders: {
          top: { style: BorderStyle.DOUBLE, size: 8, color: surahStyle.innerDivider },
          bottom: { style: BorderStyle.THICK, size: 12, color: surahStyle.frameBorder },
          left: { style: BorderStyle.SINGLE, size: 6, color: surahStyle.frameBorder },
          right: { style: BorderStyle.SINGLE, size: 6, color: surahStyle.frameBorder },
          insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
          insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
                verticalAlign: VerticalAlign.CENTER,
                shading: {
                  type: ShadingType.CLEAR,
                  color: 'auto',
                  fill: surahStyle.terjumaBg,
                },
                margins: { top: 45, bottom: 45, left: 240, right: 240 },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 0, after: 0 },
                    children: [
                      new TextRun({
                        text: '❖ ────────────  ✦ ◈ ✦  ──────────── ❖',
                        font: makeFontSpec('Segoe UI Symbol'),
                        size: 20,
                        color: surahStyle.frameBorder,
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

function buildEntryFrame(
  entry: AlratvEntry,
  style: KindStyle,
  arabicHalfPt: number,
  terjumaHalfPt: number
): Table {
  const kindDisplayLabel =
    entry.kind === 'hadith'
      ? 'حَدِیثِ نَبَوِی ﷺ'
      : entry.kind === 'surah'
      ? 'آیَتِ قُرْآنِیَّہ'
      : 'قَوْلِ مُبَارَک';

  const arabicLines = entry.arabic
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  const terjumaLines = entry.terjuma
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);

  const isUrduTerjuma = entry.terjumaScript === 'ur';
  const isVeryLongArabic = entry.arabic.length > 420;
  const isVeryLongTerjuma = entry.terjuma.length > 650;

  const terjumaChildren: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 20, after: 70 },
      children: [
        new TextRun({
          text: isUrduTerjuma ? '✦  ترجمہ  ✦' : '✦  तर्जुमा  ✦',
          bold: true,
          boldComplexScript: true,
          font: makeFontSpec(isUrduTerjuma ? 'Jameel Noori Nastaleeq' : 'Nirmala UI', isUrduTerjuma),
          size: Math.max(terjumaHalfPt, 24),
          sizeComplexScript: Math.max(terjumaHalfPt, 24),
          color: style.terjumaLabel,
        }),
      ],
    }),
    ...terjumaLines.map(
      line =>
        new Paragraph({
          alignment: AlignmentType.CENTER,
          bidirectional: isUrduTerjuma,
          spacing: { before: 20, after: 60, line: isUrduTerjuma ? 310 : 275 },
          children: [
            new TextRun({
              text: line,
              rightToLeft: isUrduTerjuma,
              font: makeFontSpec(
                isUrduTerjuma ? 'Jameel Noori Nastaleeq' : 'Nirmala UI',
                isUrduTerjuma
              ),
              size: terjumaHalfPt,
              sizeComplexScript: terjumaHalfPt,
              color: style.terjumaText,
              language: isUrduTerjuma ? { bidirectional: 'ur-PK' } : undefined,
            }),
          ],
        })
    ),
  ];

  if (entry.note && entry.note.trim()) {
    terjumaChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 50, after: 45, line: 265 },
        children: [
          new TextRun({
            text: entry.note.trim(),
            italics: true,
            font: makeFontSpec('Nirmala UI'),
            size: Math.max(terjumaHalfPt - 4, 22),
            sizeComplexScript: Math.max(terjumaHalfPt - 4, 22),
            color: style.noteText,
          }),
        ],
      })
    );
  }

  if (entry.reference && entry.reference.trim()) {
    terjumaChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 65, after: 10 },
        children: [
          new TextRun({
            text: 'हवाला / सन्दर्भ: ',
            bold: true,
            font: makeFontSpec('Nirmala UI'),
            size: Math.max(terjumaHalfPt - 4, 22),
            sizeComplexScript: Math.max(terjumaHalfPt - 4, 22),
            color: style.headerText,
          }),
          new TextRun({
            text: entry.reference.trim(),
            bold: true,
            boldComplexScript: true,
            font: makeFontSpec('Nirmala UI'),
            size: Math.max(terjumaHalfPt - 2, 24),
            sizeComplexScript: Math.max(terjumaHalfPt - 2, 24),
            color: style.refText,
          }),
        ],
      })
    );
  }

  return new Table({
    width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [PRINTABLE_WIDTH_TWIPS],
    alignment: AlignmentType.CENTER,
    borders: {
      top: { style: BorderStyle.DOUBLE, size: 18, color: style.frameBorder },
      bottom: { style: BorderStyle.DOUBLE, size: 18, color: style.frameBorder },
      left: { style: BorderStyle.DOUBLE, size: 18, color: style.frameBorder },
      right: { style: BorderStyle.DOUBLE, size: 18, color: style.frameBorder },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 8, color: style.innerDivider },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    },
    rows: [
      // Row 1: Full-Width Colorful Header & Reference Banner
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            shading: {
              type: ShadingType.CLEAR,
              color: 'auto',
              fill: style.headerBg,
            },
            margins: { top: 85, bottom: 85, left: 260, right: 260 },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0 },
                children: [
                  new TextRun({
                    text: `#${entry.id}  ·  ${kindDisplayLabel}  ·  `,
                    bold: true,
                    boldComplexScript: true,
                    font: makeFontSpec('Traditional Arabic', true),
                    size: 28,
                    sizeComplexScript: 28,
                    color: style.headerText,
                  }),
                  new TextRun({
                    text: entry.headerLabel,
                    bold: true,
                    boldComplexScript: true,
                    font: makeFontSpec('Traditional Arabic', true),
                    size: 30,
                    sizeComplexScript: 30,
                    color: style.headerText,
                  }),
                  ...(entry.reference
                    ? [
                        new TextRun({
                          text: '   |   ',
                          font: makeFontSpec('Nirmala UI'),
                          size: 26,
                          color: style.innerDivider,
                        }),
                        new TextRun({
                          text: entry.reference,
                          bold: true,
                          boldComplexScript: true,
                          font: makeFontSpec('Nirmala UI'),
                          size: 26,
                          sizeComplexScript: 26,
                          color: style.refText,
                        }),
                      ]
                    : []),
                ],
              }),
            ],
          }),
        ],
      }),

      // Row 2: Full-Width 40pt Arabic Hadith / Ayat (Centered & Colored with L/R margins)
      new TableRow({
        cantSplit: !isVeryLongArabic,
        children: [
          new TableCell({
            width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            shading: {
              type: ShadingType.CLEAR,
              color: 'auto',
              fill: 'FFFFFF',
            },
            margins: { top: 120, bottom: 120, left: 280, right: 280 },
            children: arabicLines.map(
              (line, idx) =>
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  bidirectional: true,
                  indent: { left: 80, right: 80 },
                  spacing: {
                    before: idx === 0 ? 15 : 40,
                    after: idx === arabicLines.length - 1 ? 15 : 40,
                    line: 300,
                  },
                  children: [
                    new TextRun({
                      text: line,
                      rightToLeft: true,
                      bold: true,
                      boldComplexScript: true,
                      font: makeFontSpec('Traditional Arabic', true),
                      size: arabicHalfPt,
                      sizeComplexScript: arabicHalfPt,
                      color: style.arabicText,
                      language: { bidirectional: 'ar-SA' },
                    }),
                  ],
                })
            ),
          }),
        ],
      }),

      // Row 3: Full-Width Tinted Terjuma Frame Compartment (Centered)
      new TableRow({
        cantSplit: !isVeryLongTerjuma,
        children: [
          new TableCell({
            width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            shading: {
              type: ShadingType.CLEAR,
              color: 'auto',
              fill: style.terjumaBg,
            },
            margins: { top: 100, bottom: 115, left: 260, right: 260 },
            children: terjumaChildren,
          }),
        ],
      }),
    ],
  });
}

export function buildAlratvDocxDocument(options: AlratvDocxOptions = {}): Document {
  const {
    entries = ALRATV_ENTRIES,
    palette = 'royal',
    arabicSizePt = 40,
    terjumaSizePt = 18,
  } = options;

  const activePalette = ALRATV_PALETTES[palette] || ALRATV_PALETTES.royal;
  const arabicHalfPt = Math.round(arabicSizePt * 2);
  const terjumaHalfPt = Math.round(terjumaSizePt * 2);

  const children: (Paragraph | Table)[] = [];

  // Separate Full-Width Frame for Every Single Hadith, Surah/Ayat, and Quote
  entries.forEach((entry, index) => {
    const style = activePalette.styles[entry.kind];
    children.push(buildEntryFrame(entry, style, arabicHalfPt, terjumaHalfPt));

    if (index < entries.length - 1) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 100, after: 100 },
          children: [
            new TextRun({
              text: '❖  ──  ✦  ──  ❖',
              font: makeFontSpec('Segoe UI Symbol'),
              size: 18,
              color: style.innerDivider,
            }),
          ],
        })
      );
    }
  });

  return new Document({
    title: 'Alratv Quran e Maknoon — Full-Width 40pt Framed & Colorful Edition',
    description:
      'Complete 34-page Alratv Quran e Maknoon (148 entries) converted to full-width 40pt centered, colorful, individually framed DOCX.',
    creator: 'PDFMaster Pro',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906, // A4 width in twips
              height: 16838, // A4 height in twips
            },
            margin: {
              top: 720,
              bottom: 720,
              left: 320,
              right: 320,
              header: 220,
              footer: 220,
            },
            borders: {
              pageBorders: {
                display: PageBorderDisplay.ALL_PAGES,
                offsetFrom: PageBorderOffsetFrom.PAGE,
                zOrder: PageBorderZOrder.FRONT,
              },
              pageBorderTop: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 14,
                color: activePalette.styles.surah.frameBorder,
              },
              pageBorderBottom: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 14,
                color: activePalette.styles.surah.frameBorder,
              },
              pageBorderLeft: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 14,
                color: activePalette.styles.surah.frameBorder,
              },
              pageBorderRight: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 14,
                color: activePalette.styles.surah.frameBorder,
              },
            },
          },
        },
        headers: {
          default: buildTopBannerHeader(palette),
        },
        footers: {
          default: buildBottomBannerFooter(palette),
        },
        children,
      },
    ],
  });
}

export async function generateAlratvDocxBlob(options?: AlratvDocxOptions): Promise<Blob> {
  const doc = buildAlratvDocxDocument(options);
  return await Packer.toBlob(doc);
}

export async function generateAlratvDocxBuffer(options?: AlratvDocxOptions): Promise<Buffer> {
  const doc = buildAlratvDocxDocument(options);
  return await Packer.toBuffer(doc);
}
