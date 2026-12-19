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
import {
  QaseedaEntry,
  QaseedaLine,
  RUKHSAR_BOOK_META,
  RUKHSAR_QASEEDAS,
} from '../data/rukhsarERiaz';

export type RukhsarPaletteId = 'royal-multi' | 'emerald-gold' | 'crimson-sapphire';
export type RukhsarFontPreset = 'nastaleeq' | 'naskh';

export interface RukhsarDocxOptions {
  qaseedas?: QaseedaEntry[];
  palette?: RukhsarPaletteId;
  fontPreset?: RukhsarFontPreset;
  poetrySizePt?: number;
  titleSizePt?: number;
}

export interface FrameTheme {
  name: string;
  frameBorder: string;
  innerAccent: string;
  headerBg: string;
  headerBadgeText: string;
  titleText: string;
  subtitleText: string;
  bodyBg: string;
  bodyText: string;
  coupletAltBg: string;
  refrainText: string;
  colophonBg: string;
  colophonText: string;
  ornamentColor: string;
}

const JEWEL_THEMES: FrameTheme[] = [
  // 0: Royal Emerald & Burnished Gold
  {
    name: 'Emerald Jewel',
    frameBorder: '065F46',
    innerAccent: 'D97706',
    headerBg: 'ECFDF5',
    headerBadgeText: '047857',
    titleText: '9F1239',
    subtitleText: '92400E',
    bodyBg: 'FFFFFF',
    bodyText: '111827',
    coupletAltBg: 'F8FBF9',
    refrainText: 'B91C1C',
    colophonBg: 'FFFBEB',
    colophonText: '78350F',
    ornamentColor: 'D97706',
  },
  // 1: Royal Sapphire & Crimson
  {
    name: 'Royal Sapphire',
    frameBorder: '1E3A8A',
    innerAccent: '60A5FA',
    headerBg: 'EFF6FF',
    headerBadgeText: '1D4ED8',
    titleText: '991B1B',
    subtitleText: '1E40AF',
    bodyBg: 'FFFFFF',
    bodyText: '0F172A',
    coupletAltBg: 'F8FAFC',
    refrainText: 'BE123C',
    colophonBg: 'EFF6FF',
    colophonText: '1E3A8A',
    ornamentColor: '2563EB',
  },
  // 2: Ruby Crimson & Antique Gold
  {
    name: 'Ruby Crimson',
    frameBorder: '881337',
    innerAccent: 'F59E0B',
    headerBg: 'FFF1F2',
    headerBadgeText: '9F1239',
    titleText: '881337',
    subtitleText: '9A3412',
    bodyBg: 'FFFFFF',
    bodyText: '1C1917',
    coupletAltBg: 'FFF9FA',
    refrainText: '1E3A8A',
    colophonBg: 'FEF2F2',
    colophonText: '881337',
    ornamentColor: 'D97706',
  },
  // 3: Deep Indigo & Teal
  {
    name: 'Royal Indigo',
    frameBorder: '4338CA',
    innerAccent: '14B8A6',
    headerBg: 'EEF2FF',
    headerBadgeText: '3730A3',
    titleText: '9F1239',
    subtitleText: '0F766E',
    bodyBg: 'FFFFFF',
    bodyText: '0F172A',
    coupletAltBg: 'F7F8FF',
    refrainText: 'B45309',
    colophonBg: 'F0FDFA',
    colophonText: '115E59',
    ornamentColor: '4F46E5',
  },
  // 4: Imperial Teal & Amber
  {
    name: 'Imperial Teal',
    frameBorder: '0F766E',
    innerAccent: 'F59E0B',
    headerBg: 'F0FDFA',
    headerBadgeText: '0F766E',
    titleText: '9A3412',
    subtitleText: '115E59',
    bodyBg: 'FFFFFF',
    bodyText: '1C1917',
    coupletAltBg: 'F6FEFC',
    refrainText: '9F1239',
    colophonBg: 'FFFBEB',
    colophonText: '92400E',
    ornamentColor: '0D9488',
  },
];

export const RUKHSAR_PALETTES: Record<
  RukhsarPaletteId,
  { name: string; subtitle: string; themes: FrameTheme[] }
> = {
  'royal-multi': {
    name: 'Multi-Color Jewel',
    subtitle: 'Emerald · Sapphire · Ruby · Indigo · Teal Frames',
    themes: JEWEL_THEMES,
  },
  'emerald-gold': {
    name: 'Emerald & Gold',
    subtitle: 'Uniform Emerald Borders · Warm Gold & Crimson Accents',
    themes: [JEWEL_THEMES[0], JEWEL_THEMES[4]],
  },
  'crimson-sapphire': {
    name: 'Ruby & Sapphire',
    subtitle: 'Alternating Royal Ruby & Deep Sapphire Frames',
    themes: [JEWEL_THEMES[2], JEWEL_THEMES[1]],
  },
};

export function getThemeForQaseeda(
  paletteId: RukhsarPaletteId,
  index: number
): FrameTheme {
  const palette = RUKHSAR_PALETTES[paletteId] || RUKHSAR_PALETTES['royal-multi'];
  return palette.themes[index % palette.themes.length];
}

const PRINTABLE_WIDTH_TWIPS = 11186; // A4 11906 - (360 + 360)

function toUrduDigits(numStr: string | number): string {
  const digits = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(numStr).replace(/\d/g, d => digits[Number(d)]);
}

function makeFontSpec(fontName: string, isRtl = false) {
  return {
    ascii: fontName,
    hAnsi: fontName,
    cs: fontName,
    eastAsia: fontName,
    hint: isRtl ? ('cs' as const) : ('default' as const),
  };
}

function getPrimaryUrduFont(preset: RukhsarFontPreset): string {
  return preset === 'nastaleeq' ? 'Jameel Noori Nastaleeq' : 'Traditional Arabic';
}

function chunkLinesIntoCouplets(lines: QaseedaLine[]): QaseedaLine[][] {
  const chunks: QaseedaLine[][] = [];
  let current: QaseedaLine[] = [];

  for (const line of lines) {
    if (line.isRefrain || line.isHeading) {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
      }
      chunks.push([line]);
    } else {
      current.push(line);
      if (current.length === 2) {
        chunks.push(current);
        current = [];
      }
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function buildQaseedaFrame(
  qaseeda: QaseedaEntry,
  theme: FrameTheme,
  fontPreset: RukhsarFontPreset,
  poetryHalfPt: number,
  titleHalfPt: number
): Table {
  const urduFont = getPrimaryUrduFont(fontPreset);
  const coupletChunks = chunkLinesIntoCouplets(qaseeda.lines);

  const rows: TableRow[] = [];

  // 1. UP-SIDE TOP COLORFUL ACCENT STRIP (Qaseeda Number only — no page numbers)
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
          margins: { top: 65, bottom: 65, left: 240, right: 240 },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              bidirectional: true,
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: `✦ ◈  قصیدہ نمبر ${toUrduDigits(qaseeda.number)}  ◈ ✦`,
                  rightToLeft: true,
                  bold: true,
                  boldComplexScript: true,
                  font: makeFontSpec(urduFont, true),
                  size: 28,
                  sizeComplexScript: 28,
                  color: 'FEF3C7',
                  language: { bidirectional: 'ur-PK' },
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 2. FRAMED COLORFUL TITLE HEADER ROW
  const titleCellChildren: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      bidirectional: true,
      spacing: { before: 20, after: qaseeda.subtitle || qaseeda.refrainBanner ? 40 : 10, line: 340 },
      children: [
        new TextRun({
          text: `۞  ${qaseeda.title}  ۞`,
          rightToLeft: true,
          bold: true,
          boldComplexScript: true,
          font: makeFontSpec(urduFont, true),
          size: titleHalfPt,
          sizeComplexScript: titleHalfPt,
          color: theme.titleText,
          language: { bidirectional: 'ur-PK' },
        }),
      ],
    }),
  ];

  if (qaseeda.subtitle) {
    titleCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        spacing: { before: 10, after: qaseeda.refrainBanner ? 30 : 10 },
        children: [
          new TextRun({
            text: qaseeda.subtitle,
            rightToLeft: true,
            bold: true,
            boldComplexScript: true,
            font: makeFontSpec(urduFont, true),
            size: Math.max(poetryHalfPt - 10, 38),
            sizeComplexScript: Math.max(poetryHalfPt - 10, 38),
            color: theme.subtitleText,
            language: { bidirectional: 'ur-PK' },
          }),
        ],
      })
    );
  }

  if (qaseeda.refrainBanner) {
    titleCellChildren.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        spacing: { before: 20, after: 10 },
        children: [
          new TextRun({
            text: qaseeda.refrainBanner,
            rightToLeft: true,
            bold: true,
            boldComplexScript: true,
            font: makeFontSpec(urduFont, true),
            size: poetryHalfPt + 2,
            sizeComplexScript: poetryHalfPt + 2,
            color: theme.refrainText,
            language: { bidirectional: 'ur-PK' },
          }),
        ],
      })
    );
  }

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
          margins: { top: 110, bottom: 110, left: 240, right: 240 },
          borders: {
            bottom: {
              style: BorderStyle.DOUBLE,
              size: 8,
              color: theme.innerAccent,
            },
          },
          children: titleCellChildren,
        }),
      ],
    })
  );

  // 3. COUPLET ROWS INSIDE THE FRAME (Each couplet is cantSplit so it never breaks mid-she'r!)
  coupletChunks.forEach((chunk, cIdx) => {
    const isSingleSpecial = chunk.length === 1 && (chunk[0].isRefrain || chunk[0].isHeading);
    const isAlt = cIdx % 2 === 1;
    const cellBg = isSingleSpecial
      ? theme.headerBg
      : isAlt
      ? theme.coupletAltBg
      : theme.bodyBg;

    const lineParagraphs = chunk.map((line, lIdx) => {
      const isRefrainOrHeading = Boolean(line.isRefrain || line.isHeading);
      const color = line.isHeading
        ? theme.headerBadgeText
        : line.isRefrain
        ? theme.refrainText
        : theme.bodyText;

      return new Paragraph({
        alignment: AlignmentType.CENTER,
        bidirectional: true,
        indent: { left: 80, right: 80 },
        spacing: {
          before: lIdx === 0 ? 15 : 25,
          after: lIdx === chunk.length - 1 ? 15 : 25,
          line: fontPreset === 'nastaleeq' ? 380 : 340,
        },
        children: [
          new TextRun({
            text: line.text.trim(),
            rightToLeft: true,
            bold: isRefrainOrHeading,
            boldComplexScript: isRefrainOrHeading,
            font: makeFontSpec(urduFont, true),
            size: isRefrainOrHeading ? poetryHalfPt + 2 : poetryHalfPt,
            sizeComplexScript: isRefrainOrHeading ? poetryHalfPt + 2 : poetryHalfPt,
            color,
            language: { bidirectional: 'ur-PK' },
          }),
        ],
      });
    });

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
              fill: cellBg,
            },
            margins: {
              top: cIdx === 0 ? 110 : 55,
              bottom: cIdx === coupletChunks.length - 1 ? 110 : 55,
              left: 240,
              right: 240,
            },
            borders: {
              top:
                isSingleSpecial
                  ? { style: BorderStyle.DOTTED, size: 4, color: theme.innerAccent }
                  : { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
              bottom:
                isSingleSpecial
                  ? { style: BorderStyle.DOTTED, size: 4, color: theme.innerAccent }
                  : { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
            },
            children: lineParagraphs,
          }),
        ],
      })
    );
  });

  // 4. DOWN-SIDE ORNAMENTAL COLOPHON & CLOSING STRIP INSIDE THE FRAME (No Book Title)
  const footerText = qaseeda.colophon
    ? `❖  ${qaseeda.colophon}  ❖`
    : '❖ ──────  ✦ ◈ ✦  ────── ❖';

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
          margins: { top: 80, bottom: 80, left: 240, right: 240 },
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
              bidirectional: true,
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: footerText,
                  rightToLeft: true,
                  bold: true,
                  boldComplexScript: true,
                  font: makeFontSpec(urduFont, true),
                  size: 26,
                  sizeComplexScript: 26,
                  color: theme.colophonText,
                  language: { bidirectional: 'ur-PK' },
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // 5. BOTTOM JEWEL ACCENT BAR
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
          margins: { top: 35, bottom: 35, left: 240, right: 240 },
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              spacing: { before: 0, after: 0 },
              children: [
                new TextRun({
                  text: '✦  ◈  ✦',
                  font: makeFontSpec('Segoe UI Symbol'),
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

function buildTopBannerHeader(paletteId: RukhsarPaletteId): Header {
  const theme = getThemeForQaseeda(paletteId, 0);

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

function buildBottomBannerFooter(paletteId: RukhsarPaletteId): Footer {
  const theme = getThemeForQaseeda(paletteId, 0);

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

export function buildRukhsarDocxDocument(options: RukhsarDocxOptions = {}): Document {
  const {
    qaseedas = RUKHSAR_QASEEDAS,
    palette = 'royal-multi',
    fontPreset = 'nastaleeq',
    poetrySizePt = 28,
    titleSizePt = 34,
  } = options;

  const poetryHalfPt = Math.round(poetrySizePt * 2);
  const titleHalfPt = Math.round(titleSizePt * 2);
  const primaryTheme = getThemeForQaseeda(palette, 0);

  const children: (Paragraph | Table)[] = [];

  // Every Qaseeda inside its own Full-Width Colorful Frame (single continuous flow, no page breaks)
  qaseedas.forEach((qaseeda, index) => {
    const theme = getThemeForQaseeda(palette, qaseeda.accentIndex ?? index);

    children.push(
      buildQaseedaFrame(qaseeda, theme, fontPreset, poetryHalfPt, titleHalfPt)
    );

    if (index < qaseedas.length - 1) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 130, after: 130 },
          children: [
            new TextRun({
              text: '❖  ──  ✦  ──  ❖',
              font: makeFontSpec('Segoe UI Symbol'),
              size: 18,
              color: theme.innerAccent,
            }),
          ],
        })
      );
    }
  });

  return new Document({
    title: `${RUKHSAR_BOOK_META.englishTitle} — Framed & Colorful Qaseeda Collection`,
    description:
      'Complete Rukhsar-e-Riaz Qaseedas starting from PDF page 7 (Qaseeda #1 to #82) in full-width colorful ornamental frames.',
    creator: 'Rukhsar-e-Riaz Studio',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906, // A4 width in twips
              height: 16838, // A4 height in twips
            },
            margin: {
              top: 740,
              bottom: 740,
              left: 360,
              right: 360,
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
                color: primaryTheme.frameBorder,
              },
              pageBorderBottom: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 14,
                color: primaryTheme.frameBorder,
              },
              pageBorderLeft: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 14,
                color: primaryTheme.frameBorder,
              },
              pageBorderRight: {
                style: BorderStyle.DOUBLE,
                size: 10,
                space: 14,
                color: primaryTheme.frameBorder,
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

export async function generateRukhsarDocxBlob(
  options?: RukhsarDocxOptions
): Promise<Blob> {
  const doc = buildRukhsarDocxDocument(options);
  return await Packer.toBlob(doc);
}

export async function generateRukhsarDocxBuffer(
  options?: RukhsarDocxOptions
): Promise<Buffer> {
  const doc = buildRukhsarDocxDocument(options);
  return await Packer.toBuffer(doc);
}
