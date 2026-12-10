export type WeaponId = 'assault_rifle' | 'smg' | 'shotgun' | 'sniper' | 'pistol';

export type MapId = 'abandoned_city' | 'desert_fortress' | 'futuristic_arena';

export type GameMode = 'tdm' | 'ffa' | 'duel' | 'private' | 'practice';

export type TeamId = 'alpha' | 'omega' | 'ffa';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface WeaponConfig {
  id: WeaponId;
  name: string;
  category: string;
  description: string;
  damage: number;
  headshotMultiplier: number;
  fireRateMs: number;
  reloadTimeMs: number;
  magSize: number;
  reserveMax: number;
  pellets: number;
  spreadHip: number;
  spreadAds: number;
  recoilPitch: number;
  recoilYaw: number;
  adsFov: number;
  range: number;
  automatic: boolean;
  moveSpeedMult: number;
  unlockLevel: number;
  accentColor: string;
}

export interface SkinDef {
  id: string;
  name: string;
  type: 'weapon' | 'operator';
  primaryColor: string;
  secondaryColor: string;
  emissiveColor?: string;
  unlockLevel: number;
  costCredits: number;
  rarity: 'standard' | 'tactical' | 'elite' | 'apex';
}

export type MaterialStyle =
  | 'concrete'
  | 'asphalt'
  | 'brick'
  | 'metal_rust'
  | 'container_blue'
  | 'container_orange'
  | 'car_paint'
  | 'sandstone'
  | 'sand'
  | 'wood_crate'
  | 'stone_dark'
  | 'neon_floor'
  | 'cyber_wall'
  | 'cyber_pillar'
  | 'energy_glass';

export interface MapBoxDef {
  id: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  style: MaterialStyle;
  rotY?: number;
  emissive?: string;
  noShadow?: boolean;
}

export interface MovingPlatformDef {
  id: string;
  baseX: number;
  baseY: number;
  baseZ: number;
  w: number;
  h: number;
  d: number;
  axis: 'x' | 'y' | 'z';
  amplitude: number;
  speed: number;
  phase: number;
  emissive: string;
}

export interface MapLightDef {
  x: number;
  y: number;
  z: number;
  color: string;
  intensity: number;
  distance: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
  team: TeamId;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  subtitle: string;
  description: string;
  themeColor: string;
  skyTop: string;
  skyBottom: string;
  fogColor: string;
  fogDensity: number;
  ambientColor: string;
  ambientIntensity: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: Vec3;
  bounds: { halfWidth: number; halfDepth: number; ceiling: number };
  floorStyle: MaterialStyle;
  boxes: MapBoxDef[];
  movingPlatforms: MovingPlatformDef[];
  pointLights: MapLightDef[];
  spawns: SpawnPoint[];
}

export interface LobbyPlayer {
  id: string;
  userId: string;
  username: string;
  avatar: string;
  level: number;
  team: TeamId;
  ready: boolean;
  isHost: boolean;
  isBot?: boolean;
  operatorSkin: string;
  weaponPrimary: WeaponId;
  weaponSecondary: WeaponId;
  weaponSkin: string;
  ping: number;
}

export interface RoomStatePayload {
  roomId: string;
  code: string;
  isPrivate: boolean;
  mode: GameMode;
  subMode?: 'tdm' | 'ffa' | 'duel';
  mapId: MapId;
  status: 'lobby' | 'countdown' | 'playing' | 'ended';
  maxPlayers: number;
  scoreLimit: number;
  matchDurationSec: number;
  countdownSec: number;
  timeRemainingSec: number;
  matchStartEpochMs: number;
  teamScores: { alpha: number; omega: number };
  players: LobbyPlayer[];
}

export interface PlayerNetSnapshot {
  id: string;
  username: string;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  ads: boolean;
  alive: boolean;
  health: number;
  shield: number;
  weaponId: WeaponId;
  operatorSkin: string;
  weaponSkin: string;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  streak: number;
  headshots: number;
  isBot?: boolean;
  ping: number;
}

export interface GameSnapshotPayload {
  serverTimeMs: number;
  matchElapsedSec: number;
  timeRemainingSec: number;
  teamScores: { alpha: number; omega: number };
  players: PlayerNetSnapshot[];
}

export interface ShotPayload {
  weaponId: WeaponId;
  origin: Vec3;
  direction: Vec3;
  ads: boolean;
  seq: number;
}

export interface ShotVisualBroadcast {
  shooterId: string;
  weaponId: WeaponId;
  origin: Vec3;
  endPoint: Vec3;
  hitMaterial: 'none' | 'world' | 'player';
}

export interface HitFeedbackPayload {
  targetId: string;
  damage: number;
  headshot: boolean;
  eliminated: boolean;
  targetHealth: number;
  targetShield: number;
}

export interface KillFeedEntry {
  id: string;
  killerId: string;
  killerName: string;
  killerTeam: TeamId;
  victimId: string;
  victimName: string;
  victimTeam: TeamId;
  weaponId: WeaponId;
  headshot: boolean;
  timestamp: number;
}

export interface MissionProgress {
  id: string;
  title: string;
  description: string;
  type: 'kills' | 'headshots' | 'matches' | 'wins' | 'damage';
  target: number;
  progress: number;
  rewardXp: number;
  rewardCredits: number;
  completed: boolean;
}

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  icon: string;
  rewardXp: number;
  rewardCredits: number;
}

export interface UserProfile {
  id: string;
  username: string;
  isGuest: boolean;
  avatar: string;
  level: number;
  xp: number;
  xpToNext: number;
  credits: number;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  wins: number;
  matchesPlayed: number;
  highestScore: number;
  equippedOperatorSkin: string;
  equippedWeaponSkin: string;
  equippedPrimary: WeaponId;
  equippedSecondary: WeaponId;
  unlockedSkins: string[];
  unlockedAchievements: string[];
  missions: MissionProgress[];
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  avatar: string;
  level: number;
  kills: number;
  deaths: number;
  wins: number;
  score: number;
}

export interface MatchPlayerSummary {
  id: string;
  userId: string;
  username: string;
  team: TeamId;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  score: number;
  isBot?: boolean;
}

export interface MatchResultPayload {
  matchId: string;
  mode: GameMode;
  mapId: MapId;
  winnerTeam: TeamId | 'draw';
  winnerName: string;
  teamScores: { alpha: number; omega: number };
  scoreboard: MatchPlayerSummary[];
  rewardsByUserId: Record<
    string,
    {
      xpEarned: number;
      creditsEarned: number;
      leveledUp: boolean;
      newLevel: number;
      newAchievements: string[];
    }
  >;
}
