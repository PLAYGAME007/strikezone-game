import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { MAPS } from '../../shared/maps.js';
import { SCORING } from '../../shared/progression.js';
import { WEAPONS } from '../../shared/weapons.js';
import type {
  GameMode,
  GameSnapshotPayload,
  HitFeedbackPayload,
  KillFeedEntry,
  LobbyPlayer,
  MapId,
  MatchPlayerSummary,
  MatchResultPayload,
  PlayerNetSnapshot,
  RoomStatePayload,
  ShotPayload,
  ShotVisualBroadcast,
  SpawnPoint,
  TeamId,
  UserProfile,
  Vec3,
  WeaponId
} from '../../shared/types.js';
import { getUserProfile, recordMatchRewards } from './db.js';
import { pickNewWaypoint, stepBotActor, type BotActorState } from './botAi.js';
import { normalizeVec3, raycastPlayerHitbox, raycastWorld } from './physicsRay.js';

interface WeaponAmmoState {
  mag: number;
  reserve: number;
}

interface ServerPlayer {
  id: string; // socketId or botId
  socketId: string | null;
  userId: string;
  username: string;
  avatar: string;
  level: number;
  team: TeamId;
  ready: boolean;
  isHost: boolean;
  isBot: boolean;
  operatorSkin: string;
  weaponSkin: string;
  weaponPrimary: WeaponId;
  weaponSecondary: WeaponId;
  activeWeapon: WeaponId;
  ammo: Record<WeaponId, WeaponAmmoState>;
  reloadingUntilMs: number;
  lastShotMs: number;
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
  spawnProtectUntilMs: number;
  respawnAtMs: number;
  lastDamagedAtMs: number;
  damageContributors: Map<string, number>;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  score: number;
  streak: number;
  ping: number;
  lastMoveUpdateMs: number;
  disconnectedAtMs: number | null;
  botState?: BotActorState;
}

interface RoomInstance {
  roomId: string;
  code: string;
  isPrivate: boolean;
  mode: GameMode;
  subMode: 'tdm' | 'ffa' | 'duel';
  mapId: MapId;
  status: 'lobby' | 'countdown' | 'playing' | 'ended';
  maxPlayers: number;
  scoreLimit: number;
  matchDurationSec: number;
  countdownSec: number;
  matchId: string;
  matchStartEpochMs: number;
  timeRemainingSec: number;
  teamScores: { alpha: number; omega: number };
  players: Map<string, ServerPlayer>;
  rematchVotes: Set<string>;
  lastTickMs: number;
}

const BOT_NAMES = ['Ghost_AI', 'Viper_AI', 'Apex_AI', 'Nova_AI', 'Titan_AI', 'Echo_AI'];

function createInitialAmmo(primary: WeaponId, secondary: WeaponId): Record<WeaponId, WeaponAmmoState> {
  const mk = (id: WeaponId): WeaponAmmoState => ({
    mag: WEAPONS[id].magSize,
    reserve: WEAPONS[id].reserveMax
  });
  return {
    assault_rifle: mk('assault_rifle'),
    smg: mk('smg'),
    shotgun: mk('shotgun'),
    sniper: mk('sniper'),
    pistol: mk('pistol'),
    [primary]: mk(primary),
    [secondary]: mk(secondary)
  };
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export class MatchManager {
  private io: Server;
  private rooms = new Map<string, RoomInstance>();
  private codeToRoomId = new Map<string, string>();
  private socketToRoomId = new Map<string, string>();
  private userToRoomId = new Map<string, string>();

  constructor(io: Server) {
    this.io = io;
    setInterval(() => this.tickAllRooms(), 50); // 20 Hz server authoritative simulation
  }

  public registerSocket(socket: Socket, userId: string) {
    socket.data.userId = userId;

    // Ping measurement
    socket.on('pingCheck', (clientTs: number, cb?: (serverTs: number) => void) => {
      if (typeof cb === 'function') cb(Date.now());
      const room = this.getRoomForSocket(socket.id);
      const p = room?.players.get(socket.id);
      if (p && typeof clientTs === 'number') {
        const est = Math.max(1, Math.min(999, Math.abs(Date.now() - clientTs)));
        if (est < 500) p.ping = est;
      }
    });

    socket.on('updatePing', (rttMs: number) => {
      const room = this.getRoomForSocket(socket.id);
      const p = room?.players.get(socket.id);
      if (p && typeof rttMs === 'number' && Number.isFinite(rttMs)) {
        p.ping = Math.max(1, Math.min(999, Math.round(rttMs)));
      }
    });

    socket.on(
      'joinMatchmaking',
      async (payload: { mode: GameMode; mapId: MapId }, cb?: (res: any) => void) => {
        try {
          await this.handleLeaveCurrentRoom(socket);
          const profile = await getUserProfile(userId);
          if (!profile) throw new Error('Profile not found');

          const mode = payload?.mode || 'tdm';
          const mapId = MAPS[payload?.mapId] ? payload.mapId : 'abandoned_city';
          const subMode: 'tdm' | 'ffa' | 'duel' = mode === 'duel' ? 'duel' : mode === 'ffa' ? 'ffa' : 'tdm';
          const maxPlayers = subMode === 'duel' ? 2 : 8;

          // Find open public room matching mode & map
          let targetRoom: RoomInstance | null = null;
          for (const r of this.rooms.values()) {
            if (
              !r.isPrivate &&
              r.mode === mode &&
              r.mapId === mapId &&
              r.status !== 'ended' &&
              r.players.size < r.maxPlayers
            ) {
              targetRoom = r;
              break;
            }
          }

          if (!targetRoom) {
            targetRoom = this.createRoom({
              isPrivate: false,
              mode,
              subMode,
              mapId,
              maxPlayers
            });
          }

          const player = this.addHumanToRoom(targetRoom, socket, profile);
          this.broadcastRoomState(targetRoom);
          if (targetRoom.status === 'playing') {
            socket.emit('matchStarted', this.serializeRoomState(targetRoom));
          }
          cb?.({ ok: true, room: this.serializeRoomState(targetRoom), playerId: player.id });
        } catch (err) {
          cb?.({ ok: false, error: (err as Error).message });
        }
      }
    );

    socket.on(
      'createPrivateRoom',
      async (payload: { subMode?: 'tdm' | 'ffa' | 'duel'; mapId: MapId }, cb?: (res: any) => void) => {
        try {
          await this.handleLeaveCurrentRoom(socket);
          const profile = await getUserProfile(userId);
          if (!profile) throw new Error('Profile not found');

          const subMode = payload?.subMode || 'tdm';
          const mapId = MAPS[payload?.mapId] ? payload.mapId : 'abandoned_city';
          const room = this.createRoom({
            isPrivate: true,
            mode: 'private',
            subMode,
            mapId,
            maxPlayers: subMode === 'duel' ? 2 : 8
          });
          const player = this.addHumanToRoom(room, socket, profile);
          player.isHost = true;
          player.ready = true;
          this.broadcastRoomState(room);
          cb?.({ ok: true, room: this.serializeRoomState(room), playerId: player.id });
        } catch (err) {
          cb?.({ ok: false, error: (err as Error).message });
        }
      }
    );

    socket.on('joinRoomByCode', async (payload: { code: string }, cb?: (res: any) => void) => {
      try {
        await this.handleLeaveCurrentRoom(socket);
        const profile = await getUserProfile(userId);
        if (!profile) throw new Error('Profile not found');

        const code = String(payload?.code || '').trim().toUpperCase();
        const roomId = this.codeToRoomId.get(code);
        const room = roomId ? this.rooms.get(roomId) : undefined;
        if (!room) throw new Error('Room not found. Check the room code.');
        if (room.players.size >= room.maxPlayers) throw new Error('Room is full.');
        if (room.status === 'ended') throw new Error('Match has already ended.');

        const player = this.addHumanToRoom(room, socket, profile);
        this.broadcastRoomState(room);
        if (room.status === 'playing') {
          socket.emit('matchStarted', this.serializeRoomState(room));
        }
        cb?.({ ok: true, room: this.serializeRoomState(room), playerId: player.id });
      } catch (err) {
        cb?.({ ok: false, error: (err as Error).message });
      }
    });

    socket.on(
      'startPractice',
      async (payload: { mapId: MapId; subMode?: 'tdm' | 'ffa'; botCount?: number }, cb?: (res: any) => void) => {
        try {
          await this.handleLeaveCurrentRoom(socket);
          const profile = await getUserProfile(userId);
          if (!profile) throw new Error('Profile not found');

          const mapId = MAPS[payload?.mapId] ? payload.mapId : 'abandoned_city';
          const subMode = payload?.subMode === 'tdm' ? 'tdm' : 'ffa';
          const room = this.createRoom({
            isPrivate: true,
            mode: 'practice',
            subMode,
            mapId,
            maxPlayers: 8
          });
          const human = this.addHumanToRoom(room, socket, profile);
          human.isHost = true;
          human.ready = true;

          const botTotal = Math.max(1, Math.min(6, Number(payload?.botCount) || 5));
          for (let i = 0; i < botTotal; i++) {
            this.addBotToRoom(room, i);
          }

          this.startCountdown(room);
          cb?.({ ok: true, room: this.serializeRoomState(room), playerId: human.id });
        } catch (err) {
          cb?.({ ok: false, error: (err as Error).message });
        }
      }
    );

    socket.on('reconnectRoom', async (payload: { roomId?: string }, cb?: (res: any) => void) => {
      try {
        const roomId = payload?.roomId || this.userToRoomId.get(userId);
        if (!roomId) return cb?.({ ok: false, error: 'No active match to reconnect to.' });
        const room = this.rooms.get(roomId);
        if (!room || room.status === 'ended') return cb?.({ ok: false, error: 'Match expired.' });

        let existing: ServerPlayer | undefined;
        let oldKey: string | undefined;
        for (const [key, p] of room.players.entries()) {
          if (!p.isBot && p.userId === userId) {
            existing = p;
            oldKey = key;
            break;
          }
        }
        if (!existing || !oldKey) return cb?.({ ok: false, error: 'Player slot expired.' });

        room.players.delete(oldKey);
        existing.id = socket.id;
        existing.socketId = socket.id;
        existing.disconnectedAtMs = null;
        room.players.set(socket.id, existing);
        this.socketToRoomId.set(socket.id, room.roomId);
        socket.join(room.roomId);

        this.broadcastRoomState(room);
        cb?.({ ok: true, room: this.serializeRoomState(room), playerId: existing.id });
      } catch (err) {
        cb?.({ ok: false, error: (err as Error).message });
      }
    });

    socket.on('lobbyUpdateConfig', (payload: { mapId?: MapId; subMode?: 'tdm' | 'ffa' | 'duel' }) => {
      const room = this.getRoomForSocket(socket.id);
      if (!room || room.status !== 'lobby') return;
      const p = room.players.get(socket.id);
      if (!p || !p.isHost) return;
      if (payload.mapId && MAPS[payload.mapId]) room.mapId = payload.mapId;
      if (payload.subMode && ['tdm', 'ffa', 'duel'].includes(payload.subMode)) {
        room.subMode = payload.subMode;
        room.maxPlayers = payload.subMode === 'duel' ? 2 : 8;
        room.scoreLimit = payload.subMode === 'duel' ? 15 : payload.subMode === 'tdm' ? 50 : 30;
        // Reassign teams
        let idx = 0;
        for (const pl of room.players.values()) {
          pl.team = payload.subMode === 'tdm' ? (idx % 2 === 0 ? 'alpha' : 'omega') : 'ffa';
          idx++;
        }
      }
      this.broadcastRoomState(room);
    });

    socket.on('toggleReady', () => {
      const room = this.getRoomForSocket(socket.id);
      if (!room || room.status !== 'lobby') return;
      const p = room.players.get(socket.id);
      if (!p) return;
      p.ready = !p.ready;
      this.broadcastRoomState(room);
    });

    socket.on('switchTeam', () => {
      const room = this.getRoomForSocket(socket.id);
      if (!room || room.status !== 'lobby' || room.subMode !== 'tdm') return;
      const p = room.players.get(socket.id);
      if (!p) return;
      p.team = p.team === 'alpha' ? 'omega' : 'alpha';
      this.broadcastRoomState(room);
    });

    socket.on('startMatch', () => {
      const room = this.getRoomForSocket(socket.id);
      if (!room || room.status !== 'lobby') return;
      const p = room.players.get(socket.id);
      if (!p) return;
      // Host or any player in public room with >= 1 player (allows testing/instant play or multiplayer)
      if (!p.isHost && room.isPrivate) return;
      this.startCountdown(room);
    });

    socket.on('lobbyChat', (msg: string) => {
      const room = this.getRoomForSocket(socket.id);
      if (!room) return;
      const p = room.players.get(socket.id);
      if (!p) return;
      const clean = String(msg || '').trim().slice(0, 140);
      if (!clean) return;
      this.io.to(room.roomId).emit('lobbyChat', {
        sender: p.username,
        team: p.team,
        text: clean,
        timestamp: Date.now()
      });
    });

    socket.on(
      'playerMove',
      (data: {
        x: number;
        y: number;
        z: number;
        yaw: number;
        pitch: number;
        crouching: boolean;
        sprinting: boolean;
        ads: boolean;
        weaponId: WeaponId;
      }) => {
        const room = this.getRoomForSocket(socket.id);
        if (!room || room.status !== 'playing') return;
        const p = room.players.get(socket.id);
        if (!p || !p.alive) return;

        const now = Date.now();
        const dtSec = Math.max(0.01, Math.min(0.25, (now - p.lastMoveUpdateMs) / 1000));
        p.lastMoveUpdateMs = now;

        const map = MAPS[room.mapId];
        const nx = Number(data.x);
        const ny = Number(data.y);
        const nz = Number(data.z);
        if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;

        // Anti-speedhack & anti-teleport validation
        const horizDist = Math.hypot(nx - p.x, nz - p.z);
        const maxAllowedDist = 14.5 * dtSec + 1.25;
        if (horizDist <= maxAllowedDist) {
          p.x = Math.max(-map.bounds.halfWidth + 0.5, Math.min(map.bounds.halfWidth - 0.5, nx));
          p.z = Math.max(-map.bounds.halfDepth + 0.5, Math.min(map.bounds.halfDepth - 0.5, nz));
        }
        p.y = Math.max(0, Math.min(map.bounds.ceiling, ny));
        p.yaw = Number.isFinite(data.yaw) ? data.yaw : p.yaw;
        p.pitch = Number.isFinite(data.pitch) ? Math.max(-1.55, Math.min(1.55, data.pitch)) : p.pitch;
        p.crouching = Boolean(data.crouching);
        p.sprinting = Boolean(data.sprinting) && !p.crouching;
        p.ads = Boolean(data.ads);

        if (data.weaponId && WEAPONS[data.weaponId] && (data.weaponId === p.weaponPrimary || data.weaponId === p.weaponSecondary)) {
          if (p.activeWeapon !== data.weaponId) {
            p.activeWeapon = data.weaponId;
            p.reloadingUntilMs = 0; // cancel reload on switch
          }
        }
      }
    );

    socket.on('playerShoot', (payload: ShotPayload) => {
      const room = this.getRoomForSocket(socket.id);
      if (!room || room.status !== 'playing') return;
      const shooter = room.players.get(socket.id);
      if (!shooter || !shooter.alive) return;

      const weapon = WEAPONS[payload?.weaponId];
      if (!weapon || shooter.activeWeapon !== weapon.id) return;

      const now = Date.now();
      if (now < shooter.reloadingUntilMs) return;
      if (now - shooter.lastShotMs < weapon.fireRateMs * 0.85) return;

      const ammoState = shooter.ammo[weapon.id];
      if (!ammoState || ammoState.mag <= 0) return;

      shooter.lastShotMs = now;
      ammoState.mag -= 1;
      socket.emit('ammoSync', { weaponId: weapon.id, mag: ammoState.mag, reserve: ammoState.reserve });

      // Validate origin near shooter eye
      const eyeY = shooter.y + (shooter.crouching ? 1.02 : 1.58);
      const origin: Vec3 = {
        x: shooter.x,
        y: eyeY,
        z: shooter.z
      };
      const baseDir = normalizeVec3(payload.direction || { x: 0, y: 0, z: -1 });
      const elapsedSec = Math.max(0, (now - room.matchStartEpochMs) / 1000);

      this.processWeaponShot(room, shooter, weapon.id, origin, baseDir, payload.ads, elapsedSec, now);
    });

    socket.on('playerReload', () => {
      const room = this.getRoomForSocket(socket.id);
      if (!room || room.status !== 'playing') return;
      const p = room.players.get(socket.id);
      if (!p || !p.alive) return;

      const wpn = WEAPONS[p.activeWeapon];
      const ammo = p.ammo[p.activeWeapon];
      const now = Date.now();
      if (!ammo || ammo.mag >= wpn.magSize || ammo.reserve <= 0) return;
      if (now < p.reloadingUntilMs) return;

      p.reloadingUntilMs = now + wpn.reloadTimeMs;
      setTimeout(() => {
        if (p.reloadingUntilMs === 0) return; // cancelled by weapon switch or death
        const needed = wpn.magSize - ammo.mag;
        const take = Math.min(needed, ammo.reserve);
        ammo.mag += take;
        ammo.reserve -= take;
        p.reloadingUntilMs = 0;
        if (p.socketId) {
          this.io.to(p.socketId).emit('ammoSync', {
            weaponId: p.activeWeapon,
            mag: ammo.mag,
            reserve: ammo.reserve,
            reloadDone: true
          });
        }
      }, wpn.reloadTimeMs);
    });

    socket.on('changeLoadoutInMatch', (payload: { primary?: WeaponId; secondary?: WeaponId }) => {
      const room = this.getRoomForSocket(socket.id);
      if (!room) return;
      const p = room.players.get(socket.id);
      if (!p) return;
      if (payload.primary && WEAPONS[payload.primary]) p.weaponPrimary = payload.primary;
      if (payload.secondary && WEAPONS[payload.secondary]) p.weaponSecondary = payload.secondary;
      if (!p.alive || room.status === 'lobby') {
        p.activeWeapon = p.weaponPrimary;
        p.ammo = createInitialAmmo(p.weaponPrimary, p.weaponSecondary);
      }
    });

    socket.on('requestRematch', () => {
      const room = this.getRoomForSocket(socket.id);
      if (!room || room.status !== 'ended') return;
      const p = room.players.get(socket.id);
      if (!p) return;
      room.rematchVotes.add(p.userId);
      const humanCount = [...room.players.values()].filter((pl) => !pl.isBot).length;
      if (room.rematchVotes.size >= Math.max(1, Math.ceil(humanCount / 2))) {
        this.resetRoomForRematch(room);
      } else {
        this.io.to(room.roomId).emit('rematchStatus', {
          votes: room.rematchVotes.size,
          needed: Math.max(1, Math.ceil(humanCount / 2))
        });
      }
    });

    socket.on('leaveRoom', async () => {
      await this.handleLeaveCurrentRoom(socket);
    });

    socket.on('disconnect', () => {
      const room = this.getRoomForSocket(socket.id);
      this.socketToRoomId.delete(socket.id);
      if (!room) return;
      const p = room.players.get(socket.id);
      if (!p) return;
      p.socketId = null;
      p.disconnectedAtMs = Date.now();
      // Remove if in lobby immediately, or after 25s grace period if in-match
      if (room.status === 'lobby' || room.status === 'ended') {
        room.players.delete(socket.id);
        this.userToRoomId.delete(p.userId);
        this.cleanupEmptyOrReassignHost(room);
      } else {
        this.broadcastRoomState(room);
      }
    });
  }

  private getRoomForSocket(socketId: string): RoomInstance | undefined {
    const rid = this.socketToRoomId.get(socketId);
    return rid ? this.rooms.get(rid) : undefined;
  }

  private async handleLeaveCurrentRoom(socket: Socket) {
    const room = this.getRoomForSocket(socket.id);
    if (!room) return;
    const p = room.players.get(socket.id);
    this.socketToRoomId.delete(socket.id);
    socket.leave(room.roomId);
    if (p) {
      this.userToRoomId.delete(p.userId);
      room.players.delete(socket.id);
    }
    this.cleanupEmptyOrReassignHost(room);
  }

  private cleanupEmptyOrReassignHost(room: RoomInstance) {
    const humans = [...room.players.values()].filter((pl) => !pl.isBot && pl.disconnectedAtMs === null);
    if (humans.length === 0 && [...room.players.values()].every((pl) => pl.isBot || pl.disconnectedAtMs !== null)) {
      // Keep room briefly only if someone might reconnect during active match
      const hasDisconnectedGrace = [...room.players.values()].some((pl) => !pl.isBot);
      if (!hasDisconnectedGrace) {
        this.rooms.delete(room.roomId);
        this.codeToRoomId.delete(room.code);
        return;
      }
    }
    if (![...room.players.values()].some((pl) => pl.isHost && !pl.isBot) && humans.length > 0) {
      humans[0].isHost = true;
    }
    this.broadcastRoomState(room);
  }

  private createRoom(opts: {
    isPrivate: boolean;
    mode: GameMode;
    subMode: 'tdm' | 'ffa' | 'duel';
    mapId: MapId;
    maxPlayers: number;
  }): RoomInstance {
    const roomId = `room_${crypto.randomUUID().slice(0, 10)}`;
    let code = generateRoomCode();
    while (this.codeToRoomId.has(code)) code = generateRoomCode();

    const scoreLimit = opts.subMode === 'duel' ? 15 : opts.subMode === 'tdm' ? 50 : 25;
    const matchDurationSec = opts.subMode === 'duel' ? 240 : 420;

    const room: RoomInstance = {
      roomId,
      code,
      isPrivate: opts.isPrivate,
      mode: opts.mode,
      subMode: opts.subMode,
      mapId: opts.mapId,
      status: 'lobby',
      maxPlayers: opts.maxPlayers,
      scoreLimit,
      matchDurationSec,
      countdownSec: 3,
      matchId: `match_${crypto.randomUUID().slice(0, 12)}`,
      matchStartEpochMs: 0,
      timeRemainingSec: matchDurationSec,
      teamScores: { alpha: 0, omega: 0 },
      players: new Map(),
      rematchVotes: new Set(),
      lastTickMs: Date.now()
    };

    this.rooms.set(roomId, room);
    this.codeToRoomId.set(code, roomId);
    return room;
  }

  private pickTeamForNewPlayer(room: RoomInstance): TeamId {
    if (room.subMode !== 'tdm') return 'ffa';
    let alphaCount = 0;
    let omegaCount = 0;
    for (const p of room.players.values()) {
      if (p.team === 'alpha') alphaCount++;
      else if (p.team === 'omega') omegaCount++;
    }
    return alphaCount <= omegaCount ? 'alpha' : 'omega';
  }

  private pickSpawnPoint(room: RoomInstance, team: TeamId): SpawnPoint {
    const map = MAPS[room.mapId];
    const teamSpawns = map.spawns.filter((s) => (team === 'ffa' ? true : s.team === team));
    const pool = teamSpawns.length > 0 ? teamSpawns : map.spawns;
    // Choose spawn farthest from living enemies
    let best = pool[Math.floor(Math.random() * pool.length)];
    let bestMinEnemyDist = -1;
    for (const cand of pool) {
      let minDist = 999;
      for (const other of room.players.values()) {
        if (!other.alive) continue;
        if (team !== 'ffa' && other.team === team) continue;
        const d = Math.hypot(other.x - cand.x, other.z - cand.z);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinEnemyDist) {
        bestMinEnemyDist = minDist;
        best = cand;
      }
    }
    return best;
  }

  private addHumanToRoom(room: RoomInstance, socket: Socket, profile: UserProfile): ServerPlayer {
    const team = this.pickTeamForNewPlayer(room);
    const sp = this.pickSpawnPoint(room, team);
    const isFirst = [...room.players.values()].filter((p) => !p.isBot).length === 0;

    const player: ServerPlayer = {
      id: socket.id,
      socketId: socket.id,
      userId: profile.id,
      username: profile.username,
      avatar: profile.avatar,
      level: profile.level,
      team,
      ready: false,
      isHost: isFirst,
      isBot: false,
      operatorSkin: profile.equippedOperatorSkin,
      weaponSkin: profile.equippedWeaponSkin,
      weaponPrimary: profile.equippedPrimary,
      weaponSecondary: profile.equippedSecondary,
      activeWeapon: profile.equippedPrimary,
      ammo: createInitialAmmo(profile.equippedPrimary, profile.equippedSecondary),
      reloadingUntilMs: 0,
      lastShotMs: 0,
      x: sp.x,
      y: sp.y,
      z: sp.z,
      yaw: sp.yaw,
      pitch: 0,
      crouching: false,
      sprinting: false,
      ads: false,
      alive: true,
      health: 100,
      shield: 50,
      spawnProtectUntilMs: Date.now() + 1500,
      respawnAtMs: 0,
      lastDamagedAtMs: 0,
      damageContributors: new Map(),
      kills: 0,
      deaths: 0,
      assists: 0,
      headshots: 0,
      score: 0,
      streak: 0,
      ping: 24,
      lastMoveUpdateMs: Date.now(),
      disconnectedAtMs: null
    };

    room.players.set(socket.id, player);
    this.socketToRoomId.set(socket.id, room.roomId);
    this.userToRoomId.set(profile.id, room.roomId);
    socket.join(room.roomId);
    return player;
  }

  private addBotToRoom(room: RoomInstance, index: number) {
    const botId = `bot_${index}_${crypto.randomUUID().slice(0, 6)}`;
    const team: TeamId = room.subMode === 'tdm' ? (index % 2 === 0 ? 'omega' : 'alpha') : 'ffa';
    const sp = this.pickSpawnPoint(room, team);
    const wpns: WeaponId[] = ['assault_rifle', 'smg', 'shotgun', 'pistol'];
    const weaponId = wpns[index % wpns.length];
    const map = MAPS[room.mapId];
    const wp = pickNewWaypoint(map);

    const botState: BotActorState = {
      id: botId,
      username: BOT_NAMES[index % BOT_NAMES.length],
      team,
      x: sp.x,
      y: sp.y,
      z: sp.z,
      yaw: sp.yaw,
      pitch: 0,
      crouching: false,
      sprinting: false,
      alive: true,
      weaponId,
      waypointX: wp.x,
      waypointZ: wp.z,
      repathTimer: 2,
      strafeDir: 1,
      strafeTimer: 1.5,
      lastFireMs: Date.now()
    };

    const player: ServerPlayer = {
      id: botId,
      socketId: null,
      userId: botId,
      username: botState.username,
      avatar: '🤖',
      level: 3 + (index % 5),
      team,
      ready: true,
      isHost: false,
      isBot: true,
      operatorSkin: index % 2 === 0 ? 'op_crimson' : 'op_vanguard',
      weaponSkin: 'weapon_obsidian',
      weaponPrimary: weaponId,
      weaponSecondary: 'pistol',
      activeWeapon: weaponId,
      ammo: createInitialAmmo(weaponId, 'pistol'),
      reloadingUntilMs: 0,
      lastShotMs: 0,
      x: sp.x,
      y: sp.y,
      z: sp.z,
      yaw: sp.yaw,
      pitch: 0,
      crouching: false,
      sprinting: false,
      ads: false,
      alive: true,
      health: 100,
      shield: 50,
      spawnProtectUntilMs: Date.now() + 1500,
      respawnAtMs: 0,
      lastDamagedAtMs: 0,
      damageContributors: new Map(),
      kills: 0,
      deaths: 0,
      assists: 0,
      headshots: 0,
      score: 0,
      streak: 0,
      ping: 0,
      lastMoveUpdateMs: Date.now(),
      disconnectedAtMs: null,
      botState
    };

    room.players.set(botId, player);
  }

  private startCountdown(room: RoomInstance) {
    if (room.status !== 'lobby') return;
    room.status = 'countdown';
    room.countdownSec = 3;
    room.teamScores = { alpha: 0, omega: 0 };

    for (const p of room.players.values()) {
      const sp = this.pickSpawnPoint(room, p.team);
      p.x = sp.x;
      p.y = sp.y;
      p.z = sp.z;
      p.yaw = sp.yaw;
      p.pitch = 0;
      p.alive = true;
      p.health = 100;
      p.shield = 50;
      p.kills = 0;
      p.deaths = 0;
      p.assists = 0;
      p.headshots = 0;
      p.score = 0;
      p.streak = 0;
      p.activeWeapon = p.weaponPrimary;
      p.ammo = createInitialAmmo(p.weaponPrimary, p.weaponSecondary);
      if (p.botState) {
        p.botState.x = sp.x;
        p.botState.y = sp.y;
        p.botState.z = sp.z;
        p.botState.alive = true;
      }
    }

    this.broadcastRoomState(room);

    const timer = setInterval(() => {
      if (!this.rooms.has(room.roomId) || room.status !== 'countdown') {
        clearInterval(timer);
        return;
      }
      room.countdownSec -= 1;
      if (room.countdownSec <= 0) {
        clearInterval(timer);
        room.status = 'playing';
        room.matchStartEpochMs = Date.now();
        room.timeRemainingSec = room.matchDurationSec;
        for (const p of room.players.values()) {
          p.spawnProtectUntilMs = Date.now() + 1500;
          if (p.socketId) {
            this.io.to(p.socketId).emit('ammoSync', {
              weaponId: p.activeWeapon,
              mag: p.ammo[p.activeWeapon].mag,
              reserve: p.ammo[p.activeWeapon].reserve
            });
          }
        }
        this.io.to(room.roomId).emit('matchStarted', this.serializeRoomState(room));
      } else {
        this.broadcastRoomState(room);
      }
    }, 1000);
  }

  private resetRoomForRematch(room: RoomInstance) {
    room.status = 'lobby';
    room.matchId = `match_${crypto.randomUUID().slice(0, 12)}`;
    room.rematchVotes.clear();
    room.timeRemainingSec = room.matchDurationSec;
    room.teamScores = { alpha: 0, omega: 0 };
    this.startCountdown(room);
  }

  private processWeaponShot(
    room: RoomInstance,
    shooter: ServerPlayer,
    weaponId: WeaponId,
    origin: Vec3,
    baseDir: Vec3,
    ads: boolean,
    elapsedSec: number,
    nowMs: number
  ) {
    const map = MAPS[room.mapId];
    const weapon = WEAPONS[weaponId];
    const spread = weapon.pellets > 1 ? (ads ? weapon.spreadAds : weapon.spreadHip) : 0;

    let anyHitFeedback: HitFeedbackPayload | undefined;
    let firstVisualEnd: Vec3 = {
      x: origin.x + baseDir.x * weapon.range,
      y: origin.y + baseDir.y * weapon.range,
      z: origin.z + baseDir.z * weapon.range
    };
    let firstHitMat: ShotVisualBroadcast['hitMaterial'] = 'none';

    for (let i = 0; i < weapon.pellets; i++) {
      const dir =
        spread > 0
          ? normalizeVec3({
              x: baseDir.x + (Math.random() - 0.5) * spread * 2,
              y: baseDir.y + (Math.random() - 0.5) * spread * 2,
              z: baseDir.z + (Math.random() - 0.5) * spread * 2
            })
          : baseDir;

      const worldDist = raycastWorld(map, origin, dir, weapon.range, elapsedSec);

      let closestTarget: ServerPlayer | null = null;
      let closestDist = worldDist;
      let closestHeadshot = false;

      for (const candidate of room.players.values()) {
        if (candidate.id === shooter.id || !candidate.alive) continue;
        if (room.subMode === 'tdm' && candidate.team === shooter.team) continue;
        if (nowMs < candidate.spawnProtectUntilMs) continue;

        const hit = raycastPlayerHitbox(origin, dir, candidate, closestDist);
        if (hit && hit.dist < closestDist) {
          closestDist = hit.dist;
          closestTarget = candidate;
          closestHeadshot = hit.headshot;
        }
      }

      if (i === 0) {
        firstVisualEnd = {
          x: origin.x + dir.x * closestDist,
          y: origin.y + dir.y * closestDist,
          z: origin.z + dir.z * closestDist
        };
        firstHitMat = closestTarget ? 'player' : worldDist < weapon.range ? 'world' : 'none';
      }

      if (closestTarget) {
        // Distance falloff for shotgun/SMG
        let falloff = 1;
        if (weaponId === 'shotgun' && closestDist > 14) {
          falloff = Math.max(0.35, 1 - (closestDist - 14) / 36);
        } else if (weaponId === 'smg' && closestDist > 35) {
          falloff = Math.max(0.6, 1 - (closestDist - 35) / 60);
        }

        const rawDmg = weapon.damage * falloff * (closestHeadshot ? weapon.headshotMultiplier : 1);
        const dmg = Math.max(1, Math.round(rawDmg));
        const elim = this.applyDamage(room, shooter, closestTarget, dmg, closestHeadshot, weaponId, nowMs);

        const prevFeedback: HitFeedbackPayload | undefined = anyHitFeedback;
        anyHitFeedback = {
          targetId: closestTarget.id,
          damage: (prevFeedback?.damage || 0) + dmg,
          headshot: Boolean(prevFeedback?.headshot || closestHeadshot),
          eliminated: Boolean(prevFeedback?.eliminated || elim),
          targetHealth: closestTarget.health,
          targetShield: closestTarget.shield
        };
      }
    }

    // Broadcast visual tracer & muzzle flash to other players (and shooter confirmation)
    const visual: ShotVisualBroadcast = {
      shooterId: shooter.id,
      weaponId,
      origin,
      endPoint: firstVisualEnd,
      hitMaterial: firstHitMat
    };
    this.io.to(room.roomId).emit('shotVisual', visual);

    if (anyHitFeedback && shooter.socketId) {
      this.io.to(shooter.socketId).emit('hitConfirm', anyHitFeedback);
    }
  }

  private applyDamage(
    room: RoomInstance,
    attacker: ServerPlayer,
    victim: ServerPlayer,
    damage: number,
    headshot: boolean,
    weaponId: WeaponId,
    nowMs: number
  ): boolean {
    if (!victim.alive) return false;

    victim.lastDamagedAtMs = nowMs;
    victim.damageContributors.set(attacker.id, nowMs);

    let remaining = damage;
    if (victim.shield > 0) {
      const absorbed = Math.min(victim.shield, remaining);
      victim.shield -= absorbed;
      remaining -= absorbed;
    }
    if (remaining > 0) {
      victim.health = Math.max(0, victim.health - remaining);
    }

    if (victim.socketId) {
      this.io.to(victim.socketId).emit('tookDamage', {
        attackerId: attacker.id,
        attackerX: attacker.x,
        attackerZ: attacker.z,
        damage,
        health: victim.health,
        shield: victim.shield
      });
    }

    if (victim.health > 0) return false;

    // Victim eliminated!
    victim.alive = false;
    victim.reloadingUntilMs = 0;
    victim.deaths += 1;
    victim.streak = 0;
    victim.respawnAtMs = nowMs + 2600;
    if (victim.botState) victim.botState.alive = false;

    attacker.kills += 1;
    attacker.streak += 1;
    if (headshot) attacker.headshots += 1;

    const killPts =
      SCORING.KILL_POINTS +
      (headshot ? SCORING.HEADSHOT_BONUS : 0) +
      (attacker.streak >= 3 ? SCORING.SURVIVAL_STREAK_BONUS : 0);
    attacker.score += killPts;

    // Assists for recent contributors within 7s
    for (const [contribId, atMs] of victim.damageContributors.entries()) {
      if (contribId !== attacker.id && nowMs - atMs <= 7000) {
        const helper = room.players.get(contribId);
        if (helper) {
          helper.assists += 1;
          helper.score += SCORING.ASSIST_POINTS;
        }
      }
    }
    victim.damageContributors.clear();

    if (room.subMode === 'tdm') {
      if (attacker.team === 'alpha') room.teamScores.alpha += 1;
      else if (attacker.team === 'omega') room.teamScores.omega += 1;
    }

    const feedEntry: KillFeedEntry = {
      id: `kf_${crypto.randomUUID().slice(0, 8)}`,
      killerId: attacker.id,
      killerName: attacker.username,
      killerTeam: attacker.team,
      victimId: victim.id,
      victimName: victim.username,
      victimTeam: victim.team,
      weaponId,
      headshot,
      timestamp: nowMs
    };
    this.io.to(room.roomId).emit('playerEliminated', feedEntry);

    // Check score win condition
    if (room.subMode === 'tdm') {
      if (room.teamScores.alpha >= room.scoreLimit || room.teamScores.omega >= room.scoreLimit) {
        void this.endMatch(room);
      }
    } else if (attacker.kills >= room.scoreLimit) {
      void this.endMatch(room);
    }

    return true;
  }

  private tickAllRooms() {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      const dtSec = Math.min(0.1, (now - room.lastTickMs) / 1000);
      room.lastTickMs = now;

      // Clean up expired disconnected humans (> 25s)
      for (const [key, p] of room.players.entries()) {
        if (!p.isBot && p.disconnectedAtMs !== null && now - p.disconnectedAtMs > 25000) {
          room.players.delete(key);
          this.userToRoomId.delete(p.userId);
          this.cleanupEmptyOrReassignHost(room);
        }
      }

      if (room.status !== 'playing') continue;

      const elapsedSec = (now - room.matchStartEpochMs) / 1000;
      room.timeRemainingSec = Math.max(0, room.matchDurationSec - elapsedSec);

      if (room.timeRemainingSec <= 0) {
        void this.endMatch(room);
        continue;
      }

      // Respawns & shield regeneration
      for (const p of room.players.values()) {
        if (!p.alive && now >= p.respawnAtMs) {
          const sp = this.pickSpawnPoint(room, p.team);
          p.x = sp.x;
          p.y = sp.y;
          p.z = sp.z;
          p.yaw = sp.yaw;
          p.pitch = 0;
          p.alive = true;
          p.health = 100;
          p.shield = 50;
          p.spawnProtectUntilMs = now + 1500;
          p.ammo = createInitialAmmo(p.weaponPrimary, p.weaponSecondary);
          p.activeWeapon = p.weaponPrimary;
          if (p.botState) {
            p.botState.x = sp.x;
            p.botState.y = sp.y;
            p.botState.z = sp.z;
            p.botState.alive = true;
          }
          if (p.socketId) {
            this.io.to(p.socketId).emit('playerRespawn', {
              x: sp.x,
              y: sp.y,
              z: sp.z,
              yaw: sp.yaw,
              weaponId: p.activeWeapon,
              ammo: p.ammo[p.activeWeapon]
            });
          }
        } else if (p.alive && p.shield < 50 && now - p.lastDamagedAtMs > 5000) {
          p.shield = Math.min(50, p.shield + 8 * dtSec);
        }
      }

      // Step AI bots
      const map = MAPS[room.mapId];
      const targets = [...room.players.values()].map((pl) => ({
        id: pl.id,
        team: pl.team,
        x: pl.x,
        y: pl.y,
        z: pl.z,
        crouching: pl.crouching,
        alive: pl.alive
      }));

      for (const p of room.players.values()) {
        if (!p.isBot || !p.botState || !p.alive) continue;
        stepBotActor(p.botState, map, targets, dtSec, elapsedSec, now, (bot, origin, dir) => {
          this.processWeaponShot(room, p, bot.weaponId, origin, dir, false, elapsedSec, now);
        });
        p.x = p.botState.x;
        p.y = p.botState.y;
        p.z = p.botState.z;
        p.yaw = p.botState.yaw;
        p.pitch = p.botState.pitch;
        p.sprinting = p.botState.sprinting;
      }

      // Broadcast snapshot to room
      const snapshot: GameSnapshotPayload = {
        serverTimeMs: now,
        matchElapsedSec: elapsedSec,
        timeRemainingSec: room.timeRemainingSec,
        teamScores: room.teamScores,
        players: [...room.players.values()].map(
          (pl): PlayerNetSnapshot => ({
            id: pl.id,
            username: pl.username,
            team: pl.team,
            x: pl.x,
            y: pl.y,
            z: pl.z,
            yaw: pl.yaw,
            pitch: pl.pitch,
            crouching: pl.crouching,
            sprinting: pl.sprinting,
            ads: pl.ads,
            alive: pl.alive,
            health: Math.round(pl.health),
            shield: Math.round(pl.shield),
            weaponId: pl.activeWeapon,
            operatorSkin: pl.operatorSkin,
            weaponSkin: pl.weaponSkin,
            kills: pl.kills,
            deaths: pl.deaths,
            assists: pl.assists,
            score: pl.score,
            streak: pl.streak,
            headshots: pl.headshots,
            isBot: pl.isBot,
            ping: pl.ping
          })
        )
      };

      this.io.to(room.roomId).emit('gameSnapshot', snapshot);
    }
  }

  private async endMatch(room: RoomInstance) {
    if (room.status === 'ended') return;
    room.status = 'ended';

    const sorted: MatchPlayerSummary[] = [...room.players.values()]
      .sort((a, b) => b.score - a.score || b.kills - a.kills)
      .map((p) => ({
        id: p.id,
        userId: p.userId,
        username: p.username,
        team: p.team,
        kills: p.kills,
        deaths: p.deaths,
        assists: p.assists,
        headshots: p.headshots,
        score: p.score,
        isBot: p.isBot
      }));

    let winnerTeam: TeamId | 'draw' = 'draw';
    let winnerName = 'DRAW';
    if (room.subMode === 'tdm') {
      if (room.teamScores.alpha > room.teamScores.omega) {
        winnerTeam = 'alpha';
        winnerName = 'TEAM ALPHA';
      } else if (room.teamScores.omega > room.teamScores.alpha) {
        winnerTeam = 'omega';
        winnerName = 'TEAM OMEGA';
      }
    } else if (sorted.length > 0) {
      winnerTeam = 'ffa';
      winnerName = sorted[0].username;
    }

    const rewardInputs = [...room.players.values()]
      .filter((p) => !p.isBot)
      .map((p) => {
        const won =
          room.subMode === 'tdm'
            ? p.team === winnerTeam
            : sorted[0]?.userId === p.userId;
        const xpEarned = Math.round(
          SCORING.PARTICIPATION_XP +
            p.score * SCORING.XP_PER_SCORE_UNIT +
            (won ? SCORING.WIN_XP_BONUS : 0)
        );
        const creditsEarned = Math.round(
          SCORING.PARTICIPATION_CREDITS +
            p.kills * 6 +
            (won ? SCORING.WIN_CREDITS_BONUS : 0)
        );
        return {
          userId: p.userId,
          kills: p.kills,
          deaths: p.deaths,
          assists: p.assists,
          headshots: p.headshots,
          score: p.score,
          won,
          xpEarned,
          creditsEarned
        };
      });

    const rewardsByUserId = await recordMatchRewards(room.matchId, rewardInputs);

    const payload: MatchResultPayload = {
      matchId: room.matchId,
      mode: room.mode,
      mapId: room.mapId,
      winnerTeam,
      winnerName,
      teamScores: room.teamScores,
      scoreboard: sorted,
      rewardsByUserId
    };

    this.io.to(room.roomId).emit('matchResults', payload);
  }

  private serializeRoomState(room: RoomInstance): RoomStatePayload {
    const players: LobbyPlayer[] = [...room.players.values()].map((p) => ({
      id: p.id,
      userId: p.userId,
      username: p.username,
      avatar: p.avatar,
      level: p.level,
      team: p.team,
      ready: p.ready,
      isHost: p.isHost,
      isBot: p.isBot,
      operatorSkin: p.operatorSkin,
      weaponPrimary: p.weaponPrimary,
      weaponSecondary: p.weaponSecondary,
      weaponSkin: p.weaponSkin,
      ping: p.ping
    }));

    return {
      roomId: room.roomId,
      code: room.code,
      isPrivate: room.isPrivate,
      mode: room.mode,
      subMode: room.subMode,
      mapId: room.mapId,
      status: room.status,
      maxPlayers: room.maxPlayers,
      scoreLimit: room.scoreLimit,
      matchDurationSec: room.matchDurationSec,
      countdownSec: room.countdownSec,
      timeRemainingSec: room.timeRemainingSec,
      matchStartEpochMs: room.matchStartEpochMs,
      teamScores: room.teamScores,
      players
    };
  }

  private broadcastRoomState(room: RoomInstance) {
    this.io.to(room.roomId).emit('roomState', this.serializeRoomState(room));
  }
}
