import { getMovingPlatformPosition } from '../../shared/maps.js';
import type { MapDefinition, Vec3 } from '../../shared/types.js';

export interface Aabb {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export function rayIntersectsAabb(origin: Vec3, dir: Vec3, box: Aabb, maxDist: number): number | null {
  let tmin = 0;
  let tmax = maxDist;

  // X slab
  if (Math.abs(dir.x) < 1e-8) {
    if (origin.x < box.minX || origin.x > box.maxX) return null;
  } else {
    const inv = 1 / dir.x;
    let t1 = (box.minX - origin.x) * inv;
    let t2 = (box.maxX - origin.x) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Y slab
  if (Math.abs(dir.y) < 1e-8) {
    if (origin.y < box.minY || origin.y > box.maxY) return null;
  } else {
    const inv = 1 / dir.y;
    let t1 = (box.minY - origin.y) * inv;
    let t2 = (box.maxY - origin.y) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Z slab
  if (Math.abs(dir.z) < 1e-8) {
    if (origin.z < box.minZ || origin.z > box.maxZ) return null;
  } else {
    const inv = 1 / dir.z;
    let t1 = (box.minZ - origin.z) * inv;
    let t2 = (box.maxZ - origin.z) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  return tmin >= 0 && tmin <= maxDist ? tmin : null;
}

export function raycastWorld(
  map: MapDefinition,
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  matchElapsedSec: number
): number {
  let closest = maxDist;

  // Floor plane at y = 0
  if (dir.y < -1e-6 && origin.y > 0) {
    const tFloor = -origin.y / dir.y;
    if (tFloor > 0 && tFloor < closest) {
      closest = tFloor;
    }
  }

  for (const b of map.boxes) {
    const aabb: Aabb = {
      minX: b.x - b.w * 0.5,
      maxX: b.x + b.w * 0.5,
      minY: b.y - b.h * 0.5,
      maxY: b.y + b.h * 0.5,
      minZ: b.z - b.d * 0.5,
      maxZ: b.z + b.d * 0.5
    };
    const t = rayIntersectsAabb(origin, dir, aabb, closest);
    if (t !== null && t < closest) {
      closest = t;
    }
  }

  for (const plat of map.movingPlatforms) {
    const pos = getMovingPlatformPosition(plat, matchElapsedSec);
    const aabb: Aabb = {
      minX: pos.x - plat.w * 0.5,
      maxX: pos.x + plat.w * 0.5,
      minY: pos.y - plat.h * 0.5,
      maxY: pos.y + plat.h * 0.5,
      minZ: pos.z - plat.d * 0.5,
      maxZ: pos.z + plat.d * 0.5
    };
    const t = rayIntersectsAabb(origin, dir, aabb, closest);
    if (t !== null && t < closest) {
      closest = t;
    }
  }

  return closest;
}

export function raycastPlayerHitbox(
  origin: Vec3,
  dir: Vec3,
  target: { x: number; y: number; z: number; crouching: boolean },
  maxDist: number
): { dist: number; headshot: boolean } | null {
  const headCenterY = target.y + (target.crouching ? 1.02 : 1.56);
  const headBox: Aabb = {
    minX: target.x - 0.25,
    maxX: target.x + 0.25,
    minY: headCenterY - 0.25,
    maxY: headCenterY + 0.25,
    minZ: target.z - 0.25,
    maxZ: target.z + 0.25
  };

  const headDist = rayIntersectsAabb(origin, dir, headBox, maxDist);

  const bodyBox: Aabb = {
    minX: target.x - 0.36,
    maxX: target.x + 0.36,
    minY: target.y + 0.05,
    maxY: target.y + (target.crouching ? 0.85 : 1.32),
    minZ: target.z - 0.36,
    maxZ: target.z + 0.36
  };
  const bodyDist = rayIntersectsAabb(origin, dir, bodyBox, maxDist);

  if (headDist !== null && (bodyDist === null || headDist <= bodyDist)) {
    return { dist: headDist, headshot: true };
  }
  if (bodyDist !== null) {
    return { dist: bodyDist, headshot: false };
  }
  return null;
}

export function isPointInsideObstacle(map: MapDefinition, x: number, y: number, z: number, radius = 0.35): boolean {
  if (Math.abs(x) > map.bounds.halfWidth - radius || Math.abs(z) > map.bounds.halfDepth - radius) {
    return true;
  }
  for (const b of map.boxes) {
    if (
      x + radius > b.x - b.w * 0.5 &&
      x - radius < b.x + b.w * 0.5 &&
      z + radius > b.z - b.d * 0.5 &&
      z - radius < b.z + b.d * 0.5 &&
      y + 1.6 > b.y - b.h * 0.5 &&
      y + 0.35 < b.y + b.h * 0.5
    ) {
      return true;
    }
  }
  return false;
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-8) return { x: 0, y: 0, z: -1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}
