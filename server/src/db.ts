import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { newDb } from 'pg-mem';
import { ACHIEVEMENTS, applyXpAndLevelUp, createDefaultDailyMissions, xpRequiredForLevel } from '../../shared/progression.js';
import { AVATARS, SKINS } from '../../shared/weapons.js';
import type { LeaderboardEntry, MissionProgress, UserProfile, WeaponId } from '../../shared/types.js';

interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, any>[] }>;
}

let dbClient: Queryable;
let usingPgMem = false;
const SNAPSHOT_PATH = path.resolve(process.cwd(), 'server/data/db-snapshot.json');

interface SnapshotStore {
  users: Record<string, any>[];
  matchRewards: Record<string, any>[];
}

let memStoreCache: SnapshotStore = { users: [], matchRewards: [] };

function saveMemSnapshot() {
  if (!usingPgMem) return;
  try {
    fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
    fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(memStoreCache, null, 2), 'utf8');
  } catch (err) {
    console.warn('[DB] Failed to save snapshot:', err);
  }
}

async function syncMemSnapshot() {
  if (!usingPgMem) return;
  try {
    const usersRes = await dbClient.query('SELECT * FROM users');
    const rewardsRes = await dbClient.query('SELECT * FROM match_rewards');
    memStoreCache = {
      users: usersRes.rows,
      matchRewards: rewardsRes.rows
    };
    saveMemSnapshot();
  } catch (err) {
    console.warn('[DB] Failed to sync snapshot:', err);
  }
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  is_guest BOOLEAN NOT NULL DEFAULT TRUE,
  avatar TEXT NOT NULL DEFAULT '🎯',
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  credits INTEGER NOT NULL DEFAULT 100,
  kills INTEGER NOT NULL DEFAULT 0,
  deaths INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  headshots INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  matches_played INTEGER NOT NULL DEFAULT 0,
  highest_score INTEGER NOT NULL DEFAULT 0,
  equipped_operator_skin TEXT NOT NULL DEFAULT 'op_vanguard',
  equipped_weapon_skin TEXT NOT NULL DEFAULT 'weapon_obsidian',
  equipped_primary TEXT NOT NULL DEFAULT 'assault_rifle',
  equipped_secondary TEXT NOT NULL DEFAULT 'pistol',
  unlocked_skins TEXT NOT NULL DEFAULT '["weapon_obsidian","op_vanguard"]',
  unlocked_achievements TEXT NOT NULL DEFAULT '[]',
  missions TEXT NOT NULL DEFAULT '[]',
  missions_date TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_rewards (
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  deaths INTEGER NOT NULL DEFAULT 0,
  xp_earned INTEGER NOT NULL DEFAULT 0,
  credits_earned INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (match_id, user_id)
);
`;

export async function initDatabase(): Promise<{ mode: 'postgres' | 'pg-mem' }> {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (databaseUrl) {
    try {
      const pool = new Pool({
        connectionString: databaseUrl,
        ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined
      });
      await pool.query('SELECT 1');
      await pool.query(SCHEMA_SQL);
      dbClient = pool;
      usingPgMem = false;
      console.log('[DB] Connected to PostgreSQL database.');
      return { mode: 'postgres' };
    } catch (err) {
      console.warn('[DB] PostgreSQL connection failed, falling back to pg-mem:', (err as Error).message);
    }
  }

  const mem = newDb();
  const pgAdapter = mem.adapters.createPg();
  const memPool = new pgAdapter.Pool();
  await memPool.query(SCHEMA_SQL);
  dbClient = memPool;
  usingPgMem = true;

  if (fs.existsSync(SNAPSHOT_PATH)) {
    try {
      const raw = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8')) as SnapshotStore;
      for (const u of raw.users || []) {
        await dbClient.query(
          `INSERT INTO users (
            id, username, password_hash, is_guest, avatar, level, xp, credits,
            kills, deaths, assists, headshots, wins, matches_played, highest_score,
            equipped_operator_skin, equipped_weapon_skin, equipped_primary, equipped_secondary,
            unlocked_skins, unlocked_achievements, missions, missions_date, created_at
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24
          ) ON CONFLICT (id) DO NOTHING`,
          [
            u.id, u.username, u.password_hash, u.is_guest, u.avatar, u.level, u.xp, u.credits,
            u.kills, u.deaths, u.assists, u.headshots, u.wins, u.matches_played, u.highest_score,
            u.equipped_operator_skin, u.equipped_weapon_skin, u.equipped_primary, u.equipped_secondary,
            u.unlocked_skins, u.unlocked_achievements, u.missions, u.missions_date, u.created_at
          ]
        );
      }
      for (const r of raw.matchRewards || []) {
        await dbClient.query(
          `INSERT INTO match_rewards (match_id, user_id, score, kills, deaths, xp_earned, credits_earned, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
          [r.match_id, r.user_id, r.score, r.kills, r.deaths, r.xp_earned, r.credits_earned, r.created_at]
        );
      }
      console.log(`[DB] Loaded pg-mem snapshot (${raw.users?.length || 0} users).`);
    } catch (err) {
      console.warn('[DB] Snapshot load failed, starting fresh pg-mem:', err);
    }
  } else {
    console.log('[DB] Initialized in-process PostgreSQL engine (pg-mem) with snapshot persistence.');
  }

  return { mode: 'pg-mem' };
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function rowToProfile(row: Record<string, any>): UserProfile {
  const today = todayKey();
  let missions: MissionProgress[] = [];
  try {
    missions = row.missions_date === today ? JSON.parse(row.missions || '[]') : createDefaultDailyMissions();
  } catch {
    missions = createDefaultDailyMissions();
  }
  if (!Array.isArray(missions) || missions.length === 0) {
    missions = createDefaultDailyMissions();
  }

  let unlockedSkins: string[] = ['weapon_obsidian', 'op_vanguard'];
  try {
    unlockedSkins = JSON.parse(row.unlocked_skins || '["weapon_obsidian","op_vanguard"]');
  } catch {
    // keep default
  }

  let unlockedAchievements: string[] = [];
  try {
    unlockedAchievements = JSON.parse(row.unlocked_achievements || '[]');
  } catch {
    // keep default
  }

  const level = Number(row.level) || 1;
  return {
    id: String(row.id),
    username: String(row.username),
    isGuest: Boolean(row.is_guest),
    avatar: String(row.avatar || '🎯'),
    level,
    xp: Number(row.xp) || 0,
    xpToNext: xpRequiredForLevel(level),
    credits: Number(row.credits) || 0,
    kills: Number(row.kills) || 0,
    deaths: Number(row.deaths) || 0,
    assists: Number(row.assists) || 0,
    headshots: Number(row.headshots) || 0,
    wins: Number(row.wins) || 0,
    matchesPlayed: Number(row.matches_played) || 0,
    highestScore: Number(row.highest_score) || 0,
    equippedOperatorSkin: String(row.equipped_operator_skin || 'op_vanguard'),
    equippedWeaponSkin: String(row.equipped_weapon_skin || 'weapon_obsidian'),
    equippedPrimary: (row.equipped_primary || 'assault_rifle') as WeaponId,
    equippedSecondary: (row.equipped_secondary || 'pistol') as WeaponId,
    unlockedSkins,
    unlockedAchievements,
    missions
  };
}

export async function createGuestUser(requestedName?: string): Promise<UserProfile> {
  const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const clean = (requestedName || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 14);
  const suffix = Math.floor(100 + Math.random() * 900);
  const username = clean.length >= 3 ? `${clean}_${suffix}` : `Striker_${suffix}`;
  const avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const missions = createDefaultDailyMissions();
  const now = Date.now();

  await dbClient.query(
    `INSERT INTO users (
      id, username, password_hash, is_guest, avatar, level, xp, credits,
      kills, deaths, assists, headshots, wins, matches_played, highest_score,
      equipped_operator_skin, equipped_weapon_skin, equipped_primary, equipped_secondary,
      unlocked_skins, unlocked_achievements, missions, missions_date, created_at
    ) VALUES (
      $1,$2,NULL,TRUE,$3,1,0,150,0,0,0,0,0,0,0,'op_vanguard','weapon_obsidian','assault_rifle','pistol',
      $4,'[]',$5,$6,$7
    )`,
    [
      id,
      username,
      avatar,
      JSON.stringify(['weapon_obsidian', 'op_vanguard']),
      JSON.stringify(missions),
      todayKey(),
      now
    ]
  );

  await syncMemSnapshot();
  const profile = await getUserProfile(id);
  if (!profile) throw new Error('Failed to create guest profile');
  return profile;
}

export async function registerUser(username: string, password: string, upgradeUserId?: string): Promise<UserProfile> {
  const cleanName = username.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
  if (cleanName.length < 3) throw new Error('Username must be at least 3 alphanumeric characters.');
  if (password.length < 4) throw new Error('Password must be at least 4 characters.');

  const existing = await dbClient.query('SELECT id FROM users WHERE LOWER(username) = LOWER($1)', [cleanName]);
  if (existing.rows.length > 0 && existing.rows[0].id !== upgradeUserId) {
    throw new Error('Username is already taken.');
  }

  const hash = await bcrypt.hash(password, 10);

  if (upgradeUserId) {
    const cur = await dbClient.query('SELECT * FROM users WHERE id = $1', [upgradeUserId]);
    if (cur.rows.length > 0 && cur.rows[0].is_guest) {
      await dbClient.query(
        'UPDATE users SET username = $1, password_hash = $2, is_guest = FALSE WHERE id = $3',
        [cleanName, hash, upgradeUserId]
      );
      await syncMemSnapshot();
      const updated = await getUserProfile(upgradeUserId);
      if (updated) return updated;
    }
  }

  const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const avatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
  const missions = createDefaultDailyMissions();
  await dbClient.query(
    `INSERT INTO users (
      id, username, password_hash, is_guest, avatar, level, xp, credits,
      kills, deaths, assists, headshots, wins, matches_played, highest_score,
      equipped_operator_skin, equipped_weapon_skin, equipped_primary, equipped_secondary,
      unlocked_skins, unlocked_achievements, missions, missions_date, created_at
    ) VALUES (
      $1,$2,$3,FALSE,$4,1,0,200,0,0,0,0,0,0,0,'op_vanguard','weapon_obsidian','assault_rifle','pistol',
      $5,'[]',$6,$7,$8
    )`,
    [
      id,
      cleanName,
      hash,
      avatar,
      JSON.stringify(['weapon_obsidian', 'op_vanguard']),
      JSON.stringify(missions),
      todayKey(),
      Date.now()
    ]
  );

  await syncMemSnapshot();
  const profile = await getUserProfile(id);
  if (!profile) throw new Error('Failed to create user');
  return profile;
}

export async function loginUser(username: string, password: string): Promise<UserProfile> {
  const res = await dbClient.query('SELECT * FROM users WHERE LOWER(username) = LOWER($1)', [username.trim()]);
  if (res.rows.length === 0) throw new Error('Invalid username or password.');
  const row = res.rows[0];
  if (!row.password_hash) throw new Error('Account has no password set.');
  const ok = await bcrypt.compare(password, String(row.password_hash));
  if (!ok) throw new Error('Invalid username or password.');
  return rowToProfile(row);
}

export async function getUserProfile(userId: string): Promise<UserProfile | null> {
  const res = await dbClient.query('SELECT * FROM users WHERE id = $1', [userId]);
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  const today = todayKey();
  if (row.missions_date !== today) {
    const fresh = createDefaultDailyMissions();
    await dbClient.query('UPDATE users SET missions = $1, missions_date = $2 WHERE id = $3', [
      JSON.stringify(fresh),
      today,
      userId
    ]);
    row.missions = JSON.stringify(fresh);
    row.missions_date = today;
    await syncMemSnapshot();
  }
  return rowToProfile(row);
}

export async function updateLoadout(
  userId: string,
  patch: Partial<{
    avatar: string;
    equippedPrimary: WeaponId;
    equippedSecondary: WeaponId;
    equippedWeaponSkin: string;
    equippedOperatorSkin: string;
  }>
): Promise<UserProfile> {
  const profile = await getUserProfile(userId);
  if (!profile) throw new Error('User not found');

  const avatar = patch.avatar && AVATARS.includes(patch.avatar) ? patch.avatar : profile.avatar;
  const primary = patch.equippedPrimary || profile.equippedPrimary;
  const secondary = patch.equippedSecondary || profile.equippedSecondary;
  const weaponSkin =
    patch.equippedWeaponSkin && profile.unlockedSkins.includes(patch.equippedWeaponSkin)
      ? patch.equippedWeaponSkin
      : profile.equippedWeaponSkin;
  const operatorSkin =
    patch.equippedOperatorSkin && profile.unlockedSkins.includes(patch.equippedOperatorSkin)
      ? patch.equippedOperatorSkin
      : profile.equippedOperatorSkin;

  await dbClient.query(
    `UPDATE users SET
      avatar = $1,
      equipped_primary = $2,
      equipped_secondary = $3,
      equipped_weapon_skin = $4,
      equipped_operator_skin = $5
     WHERE id = $6`,
    [avatar, primary, secondary, weaponSkin, operatorSkin, userId]
  );

  await syncMemSnapshot();
  return (await getUserProfile(userId))!;
}

export async function unlockSkin(userId: string, skinId: string): Promise<UserProfile> {
  const profile = await getUserProfile(userId);
  if (!profile) throw new Error('User not found');
  const skin = SKINS.find((s) => s.id === skinId);
  if (!skin) throw new Error('Skin not found');
  if (profile.unlockedSkins.includes(skinId)) return profile;
  if (profile.level < skin.unlockLevel) {
    throw new Error(`Requires Operator Level ${skin.unlockLevel}.`);
  }
  if (profile.credits < skin.costCredits) {
    throw new Error(`Requires ${skin.costCredits} Credits.`);
  }

  const nextSkins = [...profile.unlockedSkins, skinId];
  const nextCredits = profile.credits - skin.costCredits;
  const equipWeapon = skin.type === 'weapon' ? skinId : profile.equippedWeaponSkin;
  const equipOp = skin.type === 'operator' ? skinId : profile.equippedOperatorSkin;

  await dbClient.query(
    `UPDATE users SET
      credits = $1,
      unlocked_skins = $2,
      equipped_weapon_skin = $3,
      equipped_operator_skin = $4
     WHERE id = $5`,
    [nextCredits, JSON.stringify(nextSkins), equipWeapon, equipOp, userId]
  );

  await syncMemSnapshot();
  return (await getUserProfile(userId))!;
}

export interface MatchStatInput {
  userId: string;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  score: number;
  won: boolean;
  xpEarned: number;
  creditsEarned: number;
}

export async function recordMatchRewards(
  matchId: string,
  entries: MatchStatInput[]
): Promise<
  Record<
    string,
    {
      xpEarned: number;
      creditsEarned: number;
      leveledUp: boolean;
      newLevel: number;
      newAchievements: string[];
    }
  >
> {
  const resultMap: Record<
    string,
    {
      xpEarned: number;
      creditsEarned: number;
      leveledUp: boolean;
      newLevel: number;
      newAchievements: string[];
    }
  > = {};

  const now = Date.now();
  for (const entry of entries) {
    if (!entry.userId || entry.userId.startsWith('bot_')) continue;

    // Idempotency guard: prevent duplicate match rewards
    const dup = await dbClient.query(
      'SELECT match_id FROM match_rewards WHERE match_id = $1 AND user_id = $2',
      [matchId, entry.userId]
    );
    if (dup.rows.length > 0) continue;

    const profile = await getUserProfile(entry.userId);
    if (!profile) continue;

    let bonusXp = 0;
    let bonusCredits = 0;

    // Update daily missions
    const updatedMissions = profile.missions.map((m) => {
      if (m.completed) return m;
      let delta = 0;
      if (m.type === 'kills') delta = entry.kills;
      if (m.type === 'headshots') delta = entry.headshots;
      if (m.type === 'wins') delta = entry.won ? 1 : 0;
      if (m.type === 'matches') delta = 1;
      const nextProg = Math.min(m.target, m.progress + delta);
      const justCompleted = nextProg >= m.target;
      if (justCompleted) {
        bonusXp += m.rewardXp;
        bonusCredits += m.rewardCredits;
      }
      return { ...m, progress: nextProg, completed: justCompleted };
    });

    const newKills = profile.kills + entry.kills;
    const newDeaths = profile.deaths + entry.deaths;
    const newAssists = profile.assists + entry.assists;
    const newHeadshots = profile.headshots + entry.headshots;
    const newWins = profile.wins + (entry.won ? 1 : 0);
    const newMatches = profile.matchesPlayed + 1;
    const newHigh = Math.max(profile.highestScore, entry.score);

    // Check achievements
    const newAchievements: string[] = [];
    const unlockedSet = new Set(profile.unlockedAchievements);
    const tryUnlock = (id: string, condition: boolean) => {
      if (!unlockedSet.has(id) && condition) {
        unlockedSet.add(id);
        newAchievements.push(id);
        const def = ACHIEVEMENTS.find((a) => a.id === id);
        if (def) {
          bonusXp += def.rewardXp;
          bonusCredits += def.rewardCredits;
        }
      }
    };

    tryUnlock('first_blood', newKills >= 1);
    tryUnlock('sharpshooter', newHeadshots >= 10);
    tryUnlock('veteran_25', newKills >= 25);
    tryUnlock('champion_winner', newWins >= 3);
    tryUnlock('high_scorer', entry.score >= 1200);

    const totalXpEarned = Math.round(entry.xpEarned + bonusXp);
    const totalCreditsEarned = Math.round(entry.creditsEarned + bonusCredits);
    let xpRes = applyXpAndLevelUp(profile.level, profile.xp, totalXpEarned);

    // Check level 5 achievement after XP
    if (!unlockedSet.has('level_5') && xpRes.level >= 5) {
      unlockedSet.add('level_5');
      newAchievements.push('level_5');
    }

    await dbClient.query(
      `INSERT INTO match_rewards (match_id, user_id, score, kills, deaths, xp_earned, credits_earned, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [matchId, entry.userId, entry.score, entry.kills, entry.deaths, totalXpEarned, totalCreditsEarned, now]
    );

    await dbClient.query(
      `UPDATE users SET
        level = $1,
        xp = $2,
        credits = $3,
        kills = $4,
        deaths = $5,
        assists = $6,
        headshots = $7,
        wins = $8,
        matches_played = $9,
        highest_score = $10,
        unlocked_achievements = $11,
        missions = $12,
        missions_date = $13
       WHERE id = $14`,
      [
        xpRes.level,
        xpRes.xp,
        profile.credits + totalCreditsEarned,
        newKills,
        newDeaths,
        newAssists,
        newHeadshots,
        newWins,
        newMatches,
        newHigh,
        JSON.stringify([...unlockedSet]),
        JSON.stringify(updatedMissions),
        todayKey(),
        entry.userId
      ]
    );

    resultMap[entry.userId] = {
      xpEarned: totalXpEarned,
      creditsEarned: totalCreditsEarned,
      leveledUp: xpRes.leveledUp,
      newLevel: xpRes.level,
      newAchievements
    };
  }

  await syncMemSnapshot();
  return resultMap;
}

export async function getLeaderboard(period: 'global' | 'weekly', limit = 25): Promise<LeaderboardEntry[]> {
  if (period === 'weekly') {
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const res = await dbClient.query(
      `SELECT u.id AS user_id, u.username, u.avatar, u.level,
              COALESCE(SUM(m.kills), 0) AS kills,
              COALESCE(SUM(m.deaths), 0) AS deaths,
              u.wins,
              COALESCE(SUM(m.score), 0) AS score
       FROM users u
       JOIN match_rewards m ON m.user_id = u.id
       WHERE m.created_at >= $1
       GROUP BY u.id, u.username, u.avatar, u.level, u.wins
       ORDER BY score DESC, kills DESC
       LIMIT $2`,
      [sevenDaysAgo, limit]
    );
    if (res.rows.length > 0) {
      return res.rows.map((r, idx) => ({
        rank: idx + 1,
        userId: String(r.user_id),
        username: String(r.username),
        avatar: String(r.avatar),
        level: Number(r.level),
        kills: Number(r.kills),
        deaths: Number(r.deaths),
        wins: Number(r.wins),
        score: Number(r.score)
      }));
    }
  }

  const res = await dbClient.query(
    `SELECT id AS user_id, username, avatar, level, kills, deaths, wins, highest_score AS score
     FROM users
     ORDER BY kills DESC, highest_score DESC, level DESC
     LIMIT $1`,
    [limit]
  );

  return res.rows.map((r, idx) => ({
    rank: idx + 1,
    userId: String(r.user_id),
    username: String(r.username),
    avatar: String(r.avatar),
    level: Number(r.level),
    kills: Number(r.kills),
    deaths: Number(r.deaths),
    wins: Number(r.wins),
    score: Number(r.score)
  }));
}
