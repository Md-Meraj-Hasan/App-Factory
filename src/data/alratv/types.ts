export type AlratvEntryKind = 'hadith' | 'surah' | 'quote';

export interface AlratvEntry {
  id: number;
  pageNumber: number;
  kind: AlratvEntryKind;
  headerLabel: string; // e.g. "الحديث النبوي ﷺ", "القرآن الكريم", "امام جعفر صادق عليه السلام"
  reference: string;   // e.g. "روى البخاري 6227 ومسلم 284", "सूरह अल अहजाब 33"
  arabic: string;
  terjuma: string;
  note?: string;       // Optional commentary / tafseer / Bible cross-ref note
  terjumaScript?: 'hi' | 'ur'; // Hindi Devanagari (default) or Urdu Nastaliq (page 22)
}
