
import type { LeaderboardEntry, UserProfile, WeaponId } from '@shared/types';

const TOKEN_KEY = 'strikezone_auth_token';

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || ''
).replace(/\/+$/, '');

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {})
  };

  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE_URL}${url}`, {
    ...init,
    headers
  });

  const text = await res.text();

  let data: any;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      `Server returned a non-JSON response (${res.status}). Check API URL: ${API_BASE_URL}`
    );
  }

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }

  return data as T;
}

export async function ensureGuestOrSession(): Promise<UserProfile> {
  const token = getStoredToken();

  if (token) {
    try {
      const res = await apiFetch<{ profile: UserProfile }>('/api/profile');
      return res.profile;
    } catch {
      // Token invalid or expired; create a new guest.
    }
  }

  const guest = await apiFetch<{ token: string; profile: UserProfile }>(
    '/api/auth/guest',
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );

  setStoredToken(guest.token);
  return guest.profile;
}

export async function createNewGuest(): Promise<UserProfile> {
  const guest = await apiFetch<{ token: string; profile: UserProfile }>(
    '/api/auth/guest',
    {
      method: 'POST',
      body: JSON.stringify({})
    }
  );

  setStoredToken(guest.token);
  return guest.profile;
}

export async function loginAccount(
  username: string,
  password: string
): Promise<UserProfile> {
  const res = await apiFetch<{ token: string; profile: UserProfile }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ username, password })
    }
  );

  setStoredToken(res.token);
  return res.profile;
}

export async function registerAccount(
  username: string,
  password: string
): Promise<UserProfile> {
  const res = await apiFetch<{ token: string; profile: UserProfile }>(
    '/api/auth/register',
    {
      method: 'POST',
      body: JSON.stringify({ username, password })
    }
  );

  setStoredToken(res.token);
  return res.profile;
}

export async function refreshProfile(): Promise<UserProfile> {
  const res = await apiFetch<{ profile: UserProfile }>('/api/profile');
  return res.profile;
}

export async function saveLoadout(patch: {
  avatar?: string;
  equippedPrimary?: WeaponId;
  equippedSecondary?: WeaponId;
  equippedWeaponSkin?: string;
  equippedOperatorSkin?: string;
}): Promise<UserProfile> {
  const res = await apiFetch<{ profile: UserProfile }>(
    '/api/profile/loadout',
    {
      method: 'PUT',
      body: JSON.stringify(patch)
    }
  );

  return res.profile;
}

export async function unlockSkinApi(skinId: string): Promise<UserProfile> {
  const res = await apiFetch<{ profile: UserProfile }>(
    '/api/profile/unlock-skin',
    {
      method: 'POST',
      body: JSON.stringify({ skinId })
    }
  );

  return res.profile;
}

export async function fetchLeaderboard(
  period: 'global' | 'weekly'
): Promise<LeaderboardEntry[]> {
  const res = await apiFetch<{ entries: LeaderboardEntry[] }>(
    `/api/leaderboard?period=${period}`
  );

  return res.entries;
}
