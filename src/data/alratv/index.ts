export * from './types';
import { ALRATV_PART_1 } from './entriesPart1';
import { ALRATV_PART_2 } from './entriesPart2';
import { ALRATV_PART_3 } from './entriesPart3';
import { AlratvEntry } from './types';

// Exact 34-page mapping matching Alratv_Quran_e_Maknoon_4b3bac70.pdf (#1 to #148)
const SOURCE_PDF_PAGE_BY_ID: Record<number, number> = {
  1: 1, 2: 1, 3: 1, 4: 1, 5: 1,
  6: 2, 7: 2, 8: 2, 9: 2,
  10: 3, 11: 3, 12: 3, 13: 3,
  14: 4, 15: 4, 16: 4, 17: 4, 18: 4,
  19: 5, 20: 5, 21: 5, 22: 5, 23: 5,
  24: 6, 25: 6, 26: 6, 27: 6, 28: 6,
  29: 7, 30: 7, 31: 7, 32: 7,
  33: 8, 34: 8, 35: 8,
  36: 9, 37: 9, 38: 9, 39: 9,
  40: 10, 41: 10, 42: 10, 43: 10, 44: 10,
  45: 11, 46: 11, 47: 11, 48: 11, 49: 11,
  50: 12, 51: 12, 52: 12, 53: 12, 54: 12,
  55: 13, 56: 13, 57: 13, 58: 13, 59: 13,
  60: 14, 61: 14, 62: 14, 63: 14, 64: 14,
  65: 15, 66: 15, 67: 15, 68: 15, 69: 15,
  70: 16, 71: 16, 72: 16, 73: 16,
  74: 17, 75: 17, 76: 17, 77: 17, 78: 17,
  79: 18, 80: 18, 81: 18, 82: 18, 83: 18,
  84: 19, 85: 19, 86: 19, 87: 19,
  88: 20, 89: 20, 90: 20, 91: 20, 92: 20,
  93: 21, 94: 21, 95: 21, 96: 21, 97: 21,
  98: 22, 99: 22, 100: 22, 101: 22, 102: 22, 103: 22,
  104: 23, 105: 23, 106: 23, 107: 23,
  108: 24, 109: 24, 110: 24, 111: 24,
  112: 25, 113: 25,
  114: 26, 115: 26, 116: 26,
  117: 27, 118: 27, 119: 27,
  120: 28, 121: 28, 122: 28, 123: 28, 124: 28,
  125: 29, 126: 29, 127: 29, 128: 29, 129: 29,
  130: 30, 131: 30, 132: 30, 133: 30, 134: 30,
  135: 31, 136: 31, 137: 31, 138: 31, 139: 31,
  140: 32, 141: 32, 142: 32, 143: 32,
  144: 33, 145: 33, 146: 33, 147: 33,
  148: 34,
};

export const ALRATV_DOC_META = {
  title: 'Alratv Quran e Maknoon',
  subtitle: 'Sufi Master Younus AlGohar',
  sourcePdfPath: '/assets/aistudio/Alratv_Quran_e_Maknoon_4b3bac70.pdf',
  totalSourcePages: 34,
};

export const ALRATV_ENTRIES: AlratvEntry[] = [
  ...ALRATV_PART_1,
  ...ALRATV_PART_2,
  ...ALRATV_PART_3,
].map(entry => ({
  ...entry,
  pageNumber: SOURCE_PDF_PAGE_BY_ID[entry.id] ?? entry.pageNumber,
}));
