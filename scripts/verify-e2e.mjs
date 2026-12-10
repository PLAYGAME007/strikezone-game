import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import { io } from 'socket.io-client';

const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForServer() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await sleep(250);
  }
  throw new Error('Server did not become healthy in time');
}

async function walkTo(socket, from, to, weaponId) {
  let cx = from.x;
  let cz = from.z;
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - cx, to.z - cz) / 1.1));
  for (let i = 1; i <= steps; i++) {
    cx = from.x + ((to.x - from.x) * i) / steps;
    cz = from.z + ((to.z - from.z) * i) / steps;
    socket.emit('playerMove', {
      x: cx,
      y: 0,
      z: cz,
      yaw: 0,
      pitch: 0,
      crouching: false,
      sprinting: true,
      ads: false,
      weaponId
    });
    await sleep(60);
  }
}

async function run() {
  const serverEntry = path.resolve(process.cwd(), 'dist/server/server/src/index.js');
  const child = spawn(process.execPath, [serverEntry], {
    env: { ...process.env, PORT: String(PORT), CORS_ORIGIN: '*' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stderr = '';
  child.stderr.on('data', (d) => {
    stderr += d.toString();
  });

  try {
    const health = await waitForServer();
    assert.equal(health.ok, true, 'Health check must return ok: true');
    console.log('✓ Health check passed:', health);

    const htmlRes = await fetch(`${BASE_URL}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('STRIKE'), 'Frontend HTML must be served');
    console.log('✓ Production Vite frontend served cleanly');

    const guestRes = await fetch(`${BASE_URL}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'AlphaTester' })
    }).then((r) => r.json());
    assert.ok(guestRes.token && guestRes.profile?.id);

    const regName = `Op_${Date.now().toString().slice(-6)}`;
    const regRes = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestRes.token}`
      },
      body: JSON.stringify({ username: regName, password: 'secret123' })
    }).then((r) => r.json());
    assert.equal(regRes.profile.isGuest, false);

    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: regName, password: 'secret123' })
    }).then((r) => r.json());
    assert.equal(loginRes.profile.username, regName);

    const p2Guest = await fetch(`${BASE_URL}/api/auth/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'OmegaTester' })
    }).then((r) => r.json());
    console.log('✓ Auth (Guest, Register, Login) passed');

    const loadoutRes = await fetch(`${BASE_URL}/api/profile/loadout`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginRes.token}`
      },
      body: JSON.stringify({ equippedPrimary: 'sniper', equippedSecondary: 'pistol' })
    }).then((r) => r.json());
    assert.equal(loadoutRes.profile.equippedPrimary, 'sniper');
    console.log('✓ Loadout persistence passed');

    const s1 = io(BASE_URL, { auth: { token: loginRes.token }, transports: ['websocket'] });
    const s2 = io(BASE_URL, { auth: { token: p2Guest.token }, transports: ['websocket'] });

    await Promise.all([
      new Promise((res, rej) => { s1.once('connect', res); s1.once('connect_error', rej); }),
      new Promise((res, rej) => { s2.once('connect', res); s2.once('connect_error', rej); })
    ]);
    console.log('✓ Two Socket.IO clients authenticated & connected');

    const created = await new Promise((res) =>
      s1.emit('createPrivateRoom', { subMode: 'duel', mapId: 'desert_fortress' }, res)
    );
    assert.equal(created.ok, true);
    const code = created.room.code;

    const joined = await new Promise((res) =>
      s2.emit('joinRoomByCode', { code }, res)
    );
    assert.equal(joined.ok, true);
    assert.equal(joined.room.players.length, 2);
    console.log(`✓ Private room (${code}) join verified with 2 players`);

    const matchStartedP = new Promise((res) => s1.once('matchStarted', res));
    s1.emit('startMatch');
    await matchStartedP;
    console.log('✓ Countdown finished and matchStarted broadcast received');

    // Get initial snapshot positions
    const snap1 = await new Promise((res) => s1.once('gameSnapshot', res));
    const p1Start = snap1.players.find((p) => p.id === s1.id);
    const p2Start = snap1.players.find((p) => p.id === s2.id);

    // Wait for spawn protection (1.5s) while walking both players to clear courtyard line-of-sight
    await Promise.all([
      walkTo(s1, p1Start, { x: 0, z: -20 }, 'sniper'),
      walkTo(s2, p2Start, { x: 0, z: -26 }, 'assault_rifle')
    ]);
    await sleep(600);

    const hitP = new Promise((res) => s1.once('hitConfirm', res));
    const elimP = new Promise((res) => s2.once('playerEliminated', res));

    s1.emit('playerShoot', {
      weaponId: 'sniper',
      origin: { x: 0, y: 1.58, z: -20 },
      direction: { x: 0, y: 0, z: -1 },
      ads: true,
      seq: 1
    });

    const [hit, elim] = await Promise.all([hitP, elimP]);
    assert.equal(hit.headshot, true, 'Expected sniper headshot');
    assert.equal(hit.eliminated, true, 'Expected 1-shot sniper headshot elimination');
    assert.equal(elim.killerName, regName);
    console.log('✓ Server-authoritative raycast headshot & elimination verified:', hit);

    const practice = await new Promise((res) =>
      s1.emit('startPractice', { mapId: 'futuristic_arena', subMode: 'ffa', botCount: 3 }, res)
    );
    assert.equal(practice.ok, true);
    assert.equal(practice.room.players.length, 4);
    console.log('✓ Practice mode with 3 AI bots verified');

    const lb = await fetch(`${BASE_URL}/api/leaderboard?period=global`).then((r) => r.json());
    assert.ok(Array.isArray(lb.entries));
    console.log(`✓ Leaderboard API returned ${lb.entries.length} entries`);

    s1.disconnect();
    s2.disconnect();
    console.log('ALL E2E CHECKS PASSED!');
  } finally {
    child.kill();
    if (stderr.trim()) {
      console.error('Server stderr:', stderr);
    }
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
