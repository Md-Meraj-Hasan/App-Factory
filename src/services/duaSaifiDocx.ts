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
import { DUA_SAIFI_19_PAGES, DuaLine, DuaPage } from '../data/duaSaifi';

export type DocxFontPreset = 'traditional' | 'amiri';
export type DuaPaletteId = 'emerald-gold' | 'royal-sapphire' | 'crimson-gold';

export interface DuaFrameTheme {
  id: DuaPaletteId;
  name: string;
  subtitle: string;
  frameBorder: string;
  innerAccent: string;
  headerBg: string;
  titleText: string;
  arabicText: string;
  altBg: string;
  colophonBg: string;
  colophonText: string;
}

export const DUA_SAIFI_PALETTES: Record<DuaPaletteId, DuaFrameTheme> = {
  'emerald-gold': {
    id: 'emerald-gold',
    name: 'Emerald & Gold',
    subtitle: 'Deep Emerald Frame · Warm Gold & Ivory Accents',
    frameBorder: '065F46',
    innerAccent: 'D97706',
    headerBg: 'ECFDF5',
    titleText: '064E3B',
    arabicText: '0F172A',
    altBg: 'F0FDF4',
    colophonBg: 'FFFBEB',
    colophonText: '78350F',
  },
  'royal-sapphire': {
    id: 'royal-sapphire',
    name: 'Royal Sapphire',
    subtitle: 'Deep Sapphire Frame · Crimson & Gold Accents',
    frameBorder: '1E3A8A',
    innerAccent: '3B82F6',
    headerBg: 'EFF6FF',
    titleText: '1E3A8A',
    arabicText: '0F172A',
    altBg: 'EFF6FF',
    colophonBg: 'EFF6FF',
    colophonText: '1E3A8A',
  },
  'crimson-gold': {
    id: 'crimson-gold',
    name: 'Ruby & Gold',
    subtitle: 'Rich Ruby Borders · Burnished Gold Accents',
    frameBorder: '881337',
    innerAccent: 'D97706',
    headerBg: 'FFF1F2',
    titleText: '881337',
    arabicText: '1C1917',
    altBg: 'FFF1F2',
    colophonBg: 'FFFBEB',
    colophonText: '78350F',
  },
};

export interface DocxBuildOptions {
  fontPreset?: DocxFontPreset;
  palette?: DuaPaletteId;
  arabicFontSizePt?: number;
  titleSizePt?: number;
  lines?: DuaLine[];
  pages?: DuaPage[];
}

const PRINTABLE_WIDTH_TWIPS = 11026; // A4 11906 - (440 + 440)

function makeFontSpec(fontName: string, isRtl = true) {
  return {
    ascii: fontName,
    hAnsi: fontName,
    cs: fontName,
    eastAsia: fontName,
    hint: isRtl ? ('cs' as const) : ('default' as const),
  };
}

function getArabicFontName(preset: DocxFontPreset): string {
  return preset === 'amiri' ? 'Amiri' : 'Traditional Arabic';
}

function buildTopBannerHeader(theme: DuaFrameTheme): Header {
  return new Header({
    children: [
      new Table({
        width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [PRINTABLE_WIDTH_TWIPS],
        alignment: AlignmentType.CENTER,
        borders: {
          top: { style: BorderStyle.THICK, size: 12, color: theme.frameBorder },
          bottom: { style: BorderStyle.DOUBLE, size: 8, color: theme.innerAccent },
          left: { style: BorderStyle.SINGLE, size: 6, color: theme.frameBorder },
          right: { style: BorderStyle.SINGLE, size: 6, color: theme.frameBorder },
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
                  fill: theme.headerBg,
                },
                margins: { top: 45, bottom: 45, left: 360, right: 360 },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 0, after: 0 },
                    children: [
                      new TextRun({
                        text: '✦ ◈ ❖ ────────────  ۞  ──────────── ❖ ◈ ✦',
                        font: makeFontSpec('Segoe UI Symbol', false),
                        size: 20,
                        color: theme.frameBorder,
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

function buildBottomBannerFooter(theme: DuaFrameTheme): Footer {
  return new Footer({
    children: [
      new Table({
        width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [PRINTABLE_WIDTH_TWIPS],
        alignment: AlignmentType.CENTER,
        borders: {
          top: { style: BorderStyle.DOUBLE, size: 8, color: theme.innerAccent },
          bottom: { style: BorderStyle.THICK, size: 12, color: theme.frameBorder },
          left: { style: BorderStyle.SINGLE, size: 6, color: theme.frameBorder },
          right: { style: BorderStyle.SINGLE, size: 6, color: theme.frameBorder },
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
                  fill: theme.colophonBg,
                },
                margins: { top: 45, bottom: 45, left: 360, right: 360 },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 0, after: 0 },
                    children: [
                      new TextRun({
                        text: '❖ ────────────  ✦ ◈ ✦  ──────────── ❖',
                        font: makeFontSpec('Segoe UI Symbol', false),
                        size: 20,
                        color: theme.frameBorder,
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

function buildSingleDuaFrame(
  lines: DuaLine[],
  theme: DuaFrameTheme,
  arabicFont: string,
  arabicHalfPt: number,
  titleHalfPt: number
): Table {
  const rows: TableRow[] = [];

  // 1. Top Jewel Bismillah Bar (once at top of single continuous frame)
  rows.push(
    new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: {
            type: ShadingType.CLEAR,
            color: 'auto',
            fill: theme.frameBorder,
          },
          margins: { top: 90, bottom: 90, left: 360, right: 360 },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              bidirectional: true,
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: '✦ ◈ ❖   بِسْمِ اللّٰهِ الرَّحْمٰنِ الرَّحِيْمِ   ❖ ◈ ✦',
                  rightToLeft: true,
                  bold: true,
                  boldComplexScript: true,
                  font: makeFontSpec(arabicFont, true),
                  size: 40,
                  sizeComplexScript: 40,
                  color: 'FEF3C7',
                  language: { bidirectional: 'ar-SA' },
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 2. Framed Title Row (once at the beginning)
  rows.push(
    new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: {
            type: ShadingType.CLEAR,
            color: 'auto',
            fill: theme.headerBg,
          },
          margins: { top: 140, bottom: 140, left: 360, right: 360 },
          borders: {
            bottom: {
              style: BorderStyle.DOUBLE,
              size: 10,
              color: theme.innerAccent,
            },
          },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              bidirectional: true,
              spacing: { before: 20, after: 20 },
              children: [
                new TextRun({
                  text: '۞  دُعَائے سَیْفِیْ  ۞',
                  rightToLeft: true,
                  bold: true,
                  boldComplexScript: true,
                  font: makeFontSpec(arabicFont, true),
                  size: titleHalfPt,
                  sizeComplexScript: titleHalfPt,
                  color: theme.titleText,
                  language: { bidirectional: 'ar-SA' },
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 3. All Arabic lines continuously inside the single frame (centered + 1-space L/R margin)
  lines.forEach((line, idx) => {
    const isAlt = idx % 2 === 1;
    rows.push(
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
            verticalAlign: VerticalAlign.CENTER,
            shading: {
              type: ShadingType.CLEAR,
              color: 'auto',
              fill: isAlt ? theme.altBg : 'FFFFFF',
            },
            margins: { top: 110, bottom: 110, left: 420, right: 420 },
            borders: {
              bottom: {
                style: BorderStyle.DOTTED,
                size: 4,
                color: theme.innerAccent,
              },
            },
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                bidirectional: true,
                indent: { left: 120, right: 120 },
                spacing: { before: 20, after: 20, line: 300 },
                children: [
                  new TextRun({
                    text: line.arabic.trim(),
                    rightToLeft: true,
                    bold: true,
                    boldComplexScript: true,
                    font: makeFontSpec(arabicFont, true),
                    size: arabicHalfPt,
                    sizeComplexScript: arabicHalfPt,
                    color: theme.arabicText,
                    language: { bidirectional: 'ar-SA' },
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );
  });

  // 4. Bottom Ornamental Closing Strip
  rows.push(
    new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: {
            type: ShadingType.CLEAR,
            color: 'auto',
            fill: theme.colophonBg,
          },
          margins: { top: 75, bottom: 75, left: 360, right: 360 },
          borders: {
            top: {
              style: BorderStyle.DOUBLE,
              size: 8,
              color: theme.innerAccent,
            },
          },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: '❖ ──────  ✦ ◈ ✦  ────── ❖',
                  font: makeFontSpec('Segoe UI Symbol', false),
                  size: 22,
                  color: theme.colophonText,
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 5. Bottom Jewel Accent Bar
  rows.push(
    new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: {
            type: ShadingType.CLEAR,
            color: 'auto',
            fill: theme.frameBorder,
          },
          margins: { top: 35, bottom: 35, left: 360, right: 360 },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: '✦  ◈  ✦',
                  font: makeFontSpec('Segoe UI Symbol', false),
                  size: 20,
                  color: 'FEF3C7',
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  return new Table({
    width: { size: PRINTABLE_WIDTH_TWIPS, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    columnWidths: [PRINTABLE_WIDTH_TWIPS],
    alignment: AlignmentType.CENTER,
    borders: {
      top: { style: BorderStyle.DOUBLE, size: 18, color: theme.frameBorder },
      bottom: { style: BorderStyle.DOUBLE, size: 18, color: theme.frameBorder },
      left: { style: BorderStyle.DOUBLE, size: 18, color: theme.frameBorder },
      right: { style: BorderStyle.DOUBLE, size: 18, color: theme.frameBorder },
      insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    },
    rows,
  });
}

export function buildDuaSaifiDocument(options: DocxBuildOptions = {}): Document {
  const {
    fontPreset = 'traditional',
    palette = 'emerald-gold',
    arabicFontSizePt = 40,
    titleSizePt = 44,
    lines,
    pages = DUA_SAIFI_19_PAGES,
  } = options;

  const theme = DUA_SAIFI_PALETTES[palette] || DUA_SAIFI_PALETTES['emerald-gold'];
  const arabicFont = getArabicFontName(fontPreset);

  const arabicHalfPt = Math.round(arabicFontSizePt * 2);
  const titleHalfPt = Math.round(titleSizePt * 2);
  const allLines = lines ?? pages.flatMap(p => p.lines);

  const children: Table[] = [
    buildSingleDuaFrame(allLines, theme, arabicFont, arabicHalfPt, titleHalfPt),
  ];

  return new Document({
    title: 'Dua-e-Saifi (Arabic — Single Continuous Framed Edition)',
    description:
      'Complete Arabic Dua-e-Saifi with full Aerab and Tashkeel in a single continuous colorful ornamental frame.',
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
              left: 440,
              right: 440,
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
                space: 12,
                color: theme.frameBorder,
              },
              pageBorderBottom: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 12,
                color: theme.frameBorder,
              },
              pageBorderLeft: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 12,
                color: theme.frameBorder,
              },
              pageBorderRight: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 12,
                color: theme.frameBorder,
              },
            },
          },
        },
        headers: {
          default: buildTopBannerHeader(theme),
        },
        footers: {
          default: buildBottomBannerFooter(theme),
        },
        children,
      },
    ],
  });
}

export async function generateDuaSaifiDocxBlob(options?: DocxBuildOptions): Promise<Blob> {
  const doc = buildDuaSaifiDocument(options);
  return await Packer.toBlob(doc);
}

export async function generateDuaSaifiDocxBuffer(options?: DocxBuildOptions): Promise<Buffer> {
  const doc = buildDuaSaifiDocument(options);
  return await Packer.toBuffer(doc);
}
