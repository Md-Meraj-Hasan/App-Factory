import { RUKHSAR_PART_1 } from './part1';
import { RUKHSAR_PART_2 } from './part2';
import { RUKHSAR_PART_3 } from './part3';
import { RUKHSAR_PART_4 } from './part4';
import { QaseedaEntry } from './types';

export * from './types';

export const RUKHSAR_QASEEDAS: QaseedaEntry[] = [
  ...RUKHSAR_PART_1,
  ...RUKHSAR_PART_2,
  ...RUKHSAR_PART_3,
  ...RUKHSAR_PART_4,
];
