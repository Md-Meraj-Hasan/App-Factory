export interface DuaLine {
  arabic: string;
  urdu: string;
}

export interface DuaPage {
  pageNumber: number;
  title?: string;
  lines: DuaLine[];
}
