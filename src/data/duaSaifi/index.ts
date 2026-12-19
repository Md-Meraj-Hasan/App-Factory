export * from './types';
import { PAGES_1_TO_12 } from './pages1to12';
import { PAGES_13_TO_24 } from './pages13to24';
import { PAGES_25_TO_34 } from './pages25to34';
import { DuaPage } from './types';

export const DUA_SAIFI_PAGES: DuaPage[] = [
  ...PAGES_1_TO_12,
  ...PAGES_13_TO_24,
  ...PAGES_25_TO_34,
];

const PDF_19_PAGE_STARTS = [
  0, 15, 30, 45, 61, 77, 92, 108, 125, 141, 157, 173, 189, 206, 220, 236, 253, 269, 285,
];

const ALL_DUA_LINES = DUA_SAIFI_PAGES.flatMap(p => p.lines);

export const DUA_SAIFI_19_PAGES: DuaPage[] = PDF_19_PAGE_STARTS.map((startIdx, idx) => {
  const endIdx =
    idx < PDF_19_PAGE_STARTS.length - 1
      ? PDF_19_PAGE_STARTS[idx + 1]
      : ALL_DUA_LINES.length;
  return {
    pageNumber: idx + 1,
    title: idx === 0 ? 'دُعَائے سَیْفِیْ' : undefined,
    lines: ALL_DUA_LINES.slice(startIdx, endIdx),
  };
});

