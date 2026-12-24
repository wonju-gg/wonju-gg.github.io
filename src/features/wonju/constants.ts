import LEAGUE_RULES from '../../../config/league-rules.json';
import TIER_RULES from '../../../config/tier-rules.json';

const leagues = LEAGUE_RULES.leagues;
const timeLimitMinutes = LEAGUE_RULES.gameRules.timeLimitMinutes;

export const LEAGUE_RULE_SUMMARY = {
  bukwon: leagues['37'],
  yeongseo: leagues['38']
};

export const LEAGUE_FILTER_OPTIONS = [
  '전체 리그',
  LEAGUE_RULE_SUMMARY.bukwon.name,
  LEAGUE_RULE_SUMMARY.yeongseo.name
];

export const GAME_RULE_SUMMARY = {
  defaultEraInnings: LEAGUE_RULES.gameRules.defaultEraInnings,
  timeLimitLabel: `${Math.floor(timeLimitMinutes / 60)}시간 ${timeLimitMinutes % 60}분`,
  qualifiedMultiplier: LEAGUE_RULES.gameRules.qualifiedMultiplier
};

const W_THRESHOLDS = {
  'S+': TIER_RULES.batter.tierThresholds['S+'],
  S: TIER_RULES.batter.tierThresholds.S,
  'A+': TIER_RULES.batter.tierThresholds['A+'],
  A: TIER_RULES.batter.tierThresholds.A,
  'B+': TIER_RULES.batter.tierThresholds['B+'],
  B: TIER_RULES.batter.tierThresholds.B
};

const P_THRESHOLDS = {
  'S+': TIER_RULES.pitcher.tierThresholds['S+'],
  S: TIER_RULES.pitcher.tierThresholds.S,
  'A+': TIER_RULES.pitcher.tierThresholds['A+'],
  A: TIER_RULES.pitcher.tierThresholds.A,
  'B+': TIER_RULES.pitcher.tierThresholds['B+'],
  B: TIER_RULES.pitcher.tierThresholds.B
};

export const TIER_RULE_SUMMARY = {
  batter: {
    ...TIER_RULES.batter.qualification,
    thresholds: W_THRESHOLDS
  },
  pitcher: {
    ...TIER_RULES.pitcher.qualification,
    basisInnings: TIER_RULES.pitcher.tierThresholds.basisInnings,
    thresholds: P_THRESHOLDS
  }
};
