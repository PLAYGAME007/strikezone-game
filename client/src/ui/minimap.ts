import { MAPS } from '@shared/maps';
import type { MapId, PlayerNetSnapshot, TeamId } from '@shared/types';

export function drawMinimap(
  canvas: HTMLCanvasElement,
  mapId: MapId,
  localPos: { x: number; z: number; yaw: number },
  localId: string,
  localTeam: TeamId,
  players: PlayerNetSnapshot[]
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const map = MAPS[mapId];
  const size = canvas.width;
  const half = size * 0.5;
  const scale = size / (map.bounds.halfWidth * 2.15);

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(8, 13, 24, 0.86)';
  ctx.fillRect(0, 0, size, size);

  // Subtle radar rings
  ctx.strokeStyle = 'rgba(6, 182, 212, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(half, half, size * 0.25, 0, Math.PI * 2);
  ctx.arc(half, half, size * 0.45, 0, Math.PI * 2);
  ctx.stroke();

  // Map obstacles
  ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
  for (const b of map.boxes) {
    if (b.id.startsWith('wall_')) continue;
    const rx = half + b.x * scale - (b.w * scale) * 0.5;
    const ry = half + b.z * scale - (b.d * scale) * 0.5;
    ctx.fillRect(rx, ry, Math.max(2, b.w * scale), Math.max(2, b.d * scale));
  }

  // Other players
  for (const p of players) {
    if (!p.alive || p.id === localId) continue;
    const friendly = localTeam !== 'ffa' && p.team === localTeam;
    const px = half + p.x * scale;
    const pz = half + p.z * scale;
    ctx.fillStyle = friendly ? '#38bdf8' : '#ef4444';
    ctx.beginPath();
    ctx.arc(px, pz, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Local player triangle
  const lx = half + localPos.x * scale;
  const lz = half + localPos.z * scale;
  ctx.save();
  ctx.translate(lx, lz);
  ctx.rotate(-localPos.yaw);
  ctx.fillStyle = '#fbbf24';
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(4.5, 5);
  ctx.lineTo(-4.5, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
