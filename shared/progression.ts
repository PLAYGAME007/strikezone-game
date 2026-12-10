import type { AchievementDef, MissionProgress } from './types.js';

export const SCORING = {
  KILL_POINTS: 100,
  HEADSHOT_BONUS: 50,
  ASSIST_POINTS: 50,
  SURVIVAL_STREAK_BONUS: 25,
  XP_PER_SCORE_UNIT: 0.4,
  WIN_XP_BONUS: 120,
  WIN_CREDITS_BONUS: 60,
  PARTICIPATION_XP: 50,
  PARTICIPATION_CREDITS: 25
};

export function xpRequiredForLevel(level: number): number {
  return Math.floor(250 + (level - 1) * 140 + Math.pow(level - 1, 1.35) * 45);
}

export function applyXpAndLevelUp(currentLevel: number, currentXp: number, earnedXp: number): {
  level: number;
  xp: number;
  xpToNext: number;
  leveledUp: boolean;
} {
  let level = currentLevel;
  let xp = currentXp + Math.max(0, Math.round(earnedXp));
  let leveledUp = false;
  let req = xpRequiredForLevel(level);
  while (xp >= req && level < 100) {
    xp -= req;
    level += 1;
    leveledUp = true;
    req = xpRequiredForLevel(level);
  }
  return { level, xp, xpToNext: req, leveledUp };
}

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first_blood',
    title: 'First Blood',
    description: 'Score your very first elimination in STRIKEZONE.',
    icon: '🩸',
    rewardXp: 100,
    rewardCredits: 75
  },
  {
    id: 'sharpshooter',
    title: 'Precision Striker',
    description: 'Land 10 career headshots.',
    icon: '🎯',
    rewardXp: 200,
    rewardCredits: 120
  },
  {
    id: 'veteran_25',
    title: 'Combat Veteran',
    description: 'Reach 25 total career eliminations.',
    icon: '⚔️',
    rewardXp: 300,
    rewardCredits: 180
  },
  {
    id: 'champion_winner',
    title: 'Match Champion',
    description: 'Win 3 multiplayer or practice matches.',
    icon: '🏆',
    rewardXp: 250,
    rewardCredits: 150
  },
  {
    id: 'high_scorer',
    title: 'MVP Dominance',
    description: 'Score 1,200+ points in a single match.',
    icon: '🔥',
    rewardXp: 300,
    rewardCredits: 200
  },
  {
    id: 'level_5',
    title: 'Tier One Operator',
    description: 'Reach Operator Level 5.',
    icon: '⭐',
    rewardXp: 250,
    rewardCredits: 200
  }
];

export function createDefaultDailyMissions(): MissionProgress[] {
  return [
    {
      id: 'daily_kills',
      title: 'Frontline Elimination',
      description: 'Eliminate 10 opponents across any mode.',
      type: 'kills',
      target: 10,
      progress: 0,
      rewardXp: 180,
      rewardCredits: 90,
      completed: false
    },
    {
      id: 'daily_headshots',
      title: 'Surgical Precision',
      description: 'Score 3 headshots in matches.',
      type: 'headshots',
      target: 3,
      progress: 0,
      rewardXp: 150,
      rewardCredits: 80,
      completed: false
    },
    {
      id: 'daily_wins',
      title: 'Claim Victory',
      description: 'Win 1 match in any mode.',
      type: 'wins',
      target: 1,
      progress: 0,
      rewardXp: 200,
      rewardCredits: 110,
      completed: false
    }
  ];
}
