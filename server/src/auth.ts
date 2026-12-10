import { Router } from 'express';
import jwt from 'jsonwebtoken';
import {
  createGuestUser,
  getLeaderboard,
  getUserProfile,
  loginUser,
  registerUser,
  unlockSkin,
  updateLoadout
} from './db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'strikezone_dev_secret_key_change_in_prod';

export function signAuthToken(userId: string): string {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '14d' });
}

export function verifyAuthToken(token?: string | null): string | null {
  if (!token) return null;
  try {
    const clean = token.startsWith('Bearer ') ? token.slice(7) : token;
    const payload = jwt.verify(clean, JWT_SECRET) as { userId?: string };
    return payload.userId || null;
  } catch {
    return null;
  }
}

export function createApiRouter(dbMode: 'postgres' | 'pg-mem'): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'strikezone-server', dbMode, timestamp: Date.now() });
  });

  router.post('/auth/guest', async (req, res) => {
    try {
      const requestedName = typeof req.body?.username === 'string' ? req.body.username : undefined;
      const profile = await createGuestUser(requestedName);
      const token = signAuthToken(profile.id);
      res.json({ token, profile });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/auth/register', async (req, res) => {
    try {
      const username = String(req.body?.username || '');
      const password = String(req.body?.password || '');
      const upgradeUserId = verifyAuthToken(req.headers.authorization) || undefined;
      const profile = await registerUser(username, password, upgradeUserId);
      const token = signAuthToken(profile.id);
      res.json({ token, profile });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/auth/login', async (req, res) => {
    try {
      const username = String(req.body?.username || '');
      const password = String(req.body?.password || '');
      const profile = await loginUser(username, password);
      const token = signAuthToken(profile.id);
      res.json({ token, profile });
    } catch (err) {
      res.status(401).json({ error: (err as Error).message });
    }
  });

  router.get('/profile', async (req, res) => {
    const userId = verifyAuthToken(req.headers.authorization);
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    const profile = await getUserProfile(userId);
    if (!profile) return res.status(404).json({ error: 'Profile not found' });
    res.json({ profile });
  });

  router.put('/profile/loadout', async (req, res) => {
    try {
      const userId = verifyAuthToken(req.headers.authorization);
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });
      const profile = await updateLoadout(userId, req.body || {});
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/profile/unlock-skin', async (req, res) => {
    try {
      const userId = verifyAuthToken(req.headers.authorization);
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });
      const skinId = String(req.body?.skinId || '');
      const profile = await unlockSkin(userId, skinId);
      res.json({ profile });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/leaderboard', async (req, res) => {
    try {
      const period = req.query.period === 'weekly' ? 'weekly' : 'global';
      const entries = await getLeaderboard(period, 30);
      res.json({ period, entries });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
