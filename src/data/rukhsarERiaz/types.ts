export interface QaseedaLine {
  text: string;
  isRefrain?: boolean;
  isHeading?: boolean;
}

export interface QaseedaEntry {
  number: string; // e.g., "1", "2", "20a", "20b"
  title: string;
  subtitle?: string;
  refrainBanner?: string;
  pdfPage: number; // 7 to 88
  bookPage: number; // 1 to 82
  columns?: 1 | 2;
  rightColumn?: QaseedaLine[];
  leftColumn?: QaseedaLine[];
  lines: QaseedaLine[];
  colophon?: string;
  accentIndex: number; // color theme rotation index
}

export const RUKHSAR_BOOK_META = {
  title: 'رُخسارِ ریاض',
  englishTitle: 'Rukhsar-e-Riaz',
  author: 'یونس الگوہر',
  authorEnglish: 'Younus AlGohar',
  dedication: 'مالک الملک امام مہدی حضرت ریاض احمد گوہر شاہی',
  publisher: 'Mehdi Foundation International',
  editionNote: 'First Edition (17-07-2003) · Pages 7–88 (Qaseeda #1 to #82)',
};
