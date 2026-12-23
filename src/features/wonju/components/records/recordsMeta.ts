import { LEAGUES_CONFIG } from '../Shared';
import type { RecordFamily } from '../../records';

export type Mode = 'year' | 'leaders' | 'career';

export const MODES: { id: Mode; label: string }[] = [
  { id: 'year', label: '연도별 순위' },
  { id: 'leaders', label: '역대 1위' },
  { id: 'career', label: '통산 순위' }
];

export const FAMILY_META: Record<RecordFamily, { league: string; division: string; tone: 'brand' | 'emerald' }> = {
  북원: { league: '북원리그', division: LEAGUES_CONFIG['37']?.division || '2부', tone: 'brand' },
  영서: { league: '영서리그', division: LEAGUES_CONFIG['38']?.division || '3부', tone: 'emerald' }
};
