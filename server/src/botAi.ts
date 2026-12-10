import { WEAPONS } from '../../shared/weapons.js';
import type { MapDefinition, TeamId, Vec3, WeaponId } from '../../shared/types.js';
import { isPointInsideObstacle, normalizeVec3, raycastWorld } from './physicsRay.js';

export interface BotActorState {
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
  alive: boolean;
  weaponId: WeaponId;
  waypointX: number;
  waypointZ: number;
  repathTimer: number;
  strafeDir: number;
  strafeTimer: number;
  lastFireMs: number;
}

export interface TargetCandidate {
  id: string;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  crouching: boolean;
  alive: boolean;
}

export function pickNewWaypoint(map: MapDefinition): { x: number; z: number } {
  const hw = map.bounds.halfWidth - 4;
  const hd = map.bounds.halfDepth - 4;
  for (let i = 0; i < 12; i++) {
    const x = (Math.random() * 2 - 1) * hw;
    const z = (Math.random() * 2 - 1) * hd;
    if (!isPointInsideObstacle(map, x, 0, z, 0.5)) {
      return { x, z };
    }
  }
  return { x: 0, z: 0 };
}

export function stepBotActor(
  bot: BotActorState,
  map: MapDefinition,
  targets: TargetCandidate[],
  dtSec: number,
  matchElapsedSec: number,
  nowMs: number,
  onShoot: (bot: BotActorState, origin: Vec3, dir: Vec3) => void
): void {
  if (!bot.alive) return;

  const eyeOrigin: Vec3 = {
    x: bot.x,
    y: bot.y + 1.54,
    z: bot.z
  };

  // Find closest visible enemy
  let bestTarget: TargetCandidate | null = null;
  let bestDist = Infinity;

  for (const t of targets) {
    if (!t.alive || t.id === bot.id) continue;
    if (bot.team !== 'ffa' && t.team === bot.team) continue;

    const dx = t.x - eyeOrigin.x;
    const dy = (t.y + 1.35) - eyeOrigin.y;
    const dz = t.z - eyeOrigin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 62 || dist < 0.5) continue;

    const dir = normalizeVec3({ x: dx, y: dy, z: dz });
    const wallDist = raycastWorld(map, eyeOrigin, dir, dist, matchElapsedSec);
    if (wallDist >= dist - 0.35 && dist < bestDist) {
      bestDist = dist;
      bestTarget = t;
    }
  }

  bot.strafeTimer -= dtSec;
  if (bot.strafeTimer <= 0) {
    bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
    bot.strafeTimer = 1.0 + Math.random() * 1.4;
  }

  if (bestTarget) {
    // Combat behavior: face target, strafe, and fire with realistic spread
    const dx = bestTarget.x - bot.x;
    const dy = (bestTarget.y + 1.32) - (bot.y + 1.54);
    const dz = bestTarget.z - bot.z;
    const horizDist = Math.hypot(dx, dz);

    const targetYaw = Math.atan2(-dx, -dz);
    const targetPitch = Math.atan2(dy, Math.max(0.1, horizDist));
    bot.yaw = targetYaw;
    bot.pitch = targetPitch;
    bot.sprinting = false;

    // Strafe perpendicular + keep preferred combat distance
    const perpX = Math.cos(bot.yaw) * bot.strafeDir;
    const perpZ = -Math.sin(bot.yaw) * bot.strafeDir;
    const approach = bestDist > 16 ? 0.55 : bestDist < 7 ? -0.55 : 0;
    const fwdX = -Math.sin(bot.yaw) * approach;
    const fwdZ = -Math.cos(bot.yaw) * approach;

    const moveSpeed = 4.6 * dtSec;
    const nx = bot.x + (perpX + fwdX) * moveSpeed;
    const nz = bot.z + (perpZ + fwdZ) * moveSpeed;

    if (!isPointInsideObstacle(map, nx, bot.y, bot.z, 0.42)) bot.x = nx;
    if (!isPointInsideObstacle(map, bot.x, bot.y, nz, 0.42)) bot.z = nz;

    const wpn = WEAPONS[bot.weaponId];
    const botFireCooldown = Math.max(wpn.fireRateMs * 1.85, 240);
    if (nowMs - bot.lastFireMs >= botFireCooldown) {
      bot.lastFireMs = nowMs;
      const aimInaccuracy = 0.045;
      const shotDir = normalizeVec3({
        x: dx + (Math.random() - 0.5) * aimInaccuracy * bestDist,
        y: dy + (Math.random() - 0.5) * aimInaccuracy * bestDist,
        z: dz + (Math.random() - 0.5) * aimInaccuracy * bestDist
      });
      onShoot(bot, eyeOrigin, shotDir);
    }
    return;
  }

  // Patrol behavior
  bot.repathTimer -= dtSec;
  const distToWp = Math.hypot(bot.waypointX - bot.x, bot.waypointZ - bot.z);
  if (bot.repathTimer <= 0 || distToWp < 1.8) {
    const wp = pickNewWaypoint(map);
    bot.waypointX = wp.x;
    bot.waypointZ = wp.z;
    bot.repathTimer = 3.0 + Math.random() * 3.0;
  }

  const dx = bot.waypointX - bot.x;
  const dz = bot.waypointZ - bot.z;
  const len = Math.max(0.01, Math.hypot(dx, dz));
  const vx = dx / len;
  const vz = dz / len;
  bot.yaw = Math.atan2(-vx, -vz);
  bot.pitch = 0;
  bot.sprinting = true;

  const patrolSpeed = 5.4 * dtSec;
  const nextX = bot.x + vx * patrolSpeed;
  const nextZ = bot.z + vz * patrolSpeed;
  let moved = false;
  if (!isPointInsideObstacle(map, nextX, bot.y, bot.z, 0.42)) {
    bot.x = nextX;
    moved = true;
  }
  if (!isPointInsideObstacle(map, bot.x, bot.y, nextZ, 0.42)) {
    bot.z = nextZ;
    moved = true;
  }
  if (!moved) {
    const wp = pickNewWaypoint(map);
    bot.waypointX = wp.x;
    bot.waypointZ = wp.z;
  }
}
