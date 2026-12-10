import * as THREE from 'three';
import type { MaterialStyle } from '@shared/types';

const materialCache = new Map<string, THREE.MeshStandardMaterial>();

function makeCanvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, s: number) => void,
  repeat = 1
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function getStyleMaterial(style: MaterialStyle, emissiveHex?: string, repeat = 1): THREE.MeshStandardMaterial {
  const key = `${style}_${emissiveHex || 'none'}_${repeat}`;
  const cached = materialCache.get(key);
  if (cached) return cached;

  let mat: THREE.MeshStandardMaterial;

  switch (style) {
    case 'asphalt': {
      const tex = makeCanvasTexture(
        256,
        (ctx, s) => {
          ctx.fillStyle = '#272c35';
          ctx.fillRect(0, 0, s, s);
          for (let i = 0; i < 1600; i++) {
            ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.08)';
            ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
          }
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.38)';
          ctx.lineWidth = 4;
          ctx.setLineDash([20, 18]);
          ctx.beginPath();
          ctx.moveTo(s * 0.5, 0);
          ctx.lineTo(s * 0.5, s);
          ctx.stroke();
        },
        repeat
      );
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0.08 });
      break;
    }

    case 'concrete': {
      const tex = makeCanvasTexture(128, (ctx, s) => {
        ctx.fillStyle = '#64748b';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 500; i++) {
          ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.09)';
          ctx.fillRect(Math.random() * s, Math.random() * s, 3, 3);
        }
        ctx.strokeStyle = 'rgba(15,23,42,0.22)';
        ctx.strokeRect(1, 1, s - 2, s - 2);
      });
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0.1 });
      break;
    }

    case 'brick': {
      const tex = makeCanvasTexture(128, (ctx, s) => {
        ctx.fillStyle = '#5c3a31';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = '#7c4a3d';
        const rows = 8;
        const rowH = s / rows;
        for (let r = 0; r < rows; r++) {
          const offset = (r % 2) * 16;
          for (let x = -16; x < s; x += 32) {
            ctx.fillRect(x + offset + 2, r * rowH + 2, 28, rowH - 4);
          }
        }
      });
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0.05 });
      break;
    }

    case 'container_blue':
    case 'container_orange': {
      const base = style === 'container_blue' ? '#1d4ed8' : '#c2410c';
      const dark = style === 'container_blue' ? '#1e3a8a' : '#7c2d12';
      const tex = makeCanvasTexture(128, (ctx, s) => {
        ctx.fillStyle = base;
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = dark;
        for (let x = 0; x < s; x += 12) {
          ctx.fillRect(x, 0, 5, s);
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.2)';
        ctx.lineWidth = 4;
        ctx.strokeRect(2, 2, s - 4, s - 4);
      });
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.45 });
      break;
    }

    case 'car_paint': {
      mat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.65 });
      break;
    }

    case 'metal_rust': {
      mat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.65, metalness: 0.55 });
      break;
    }

    case 'sand': {
      const tex = makeCanvasTexture(
        256,
        (ctx, s) => {
          ctx.fillStyle = '#d4a36a';
          ctx.fillRect(0, 0, s, s);
          for (let i = 0; i < 1400; i++) {
            ctx.fillStyle = i % 2 === 0 ? 'rgba(255,245,220,0.08)' : 'rgba(120,75,30,0.08)';
            ctx.fillRect(Math.random() * s, Math.random() * s, 3, 2);
          }
        },
        repeat
      );
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0.02 });
      break;
    }

    case 'sandstone': {
      const tex = makeCanvasTexture(128, (ctx, s) => {
        ctx.fillStyle = '#c08b53';
        ctx.fillRect(0, 0, s, s);
        ctx.strokeStyle = 'rgba(92, 56, 22, 0.25)';
        for (let y = 0; y < s; y += 32) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(s, y);
          ctx.stroke();
        }
      });
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0.04 });
      break;
    }

    case 'stone_dark': {
      mat = new THREE.MeshStandardMaterial({ color: '#785a3c', roughness: 0.85, metalness: 0.08 });
      break;
    }

    case 'wood_crate': {
      const tex = makeCanvasTexture(128, (ctx, s) => {
        ctx.fillStyle = '#8b5a2b';
        ctx.fillRect(0, 0, s, s);
        ctx.strokeStyle = '#5c3a1a';
        ctx.lineWidth = 10;
        ctx.strokeRect(5, 5, s - 10, s - 10);
        ctx.beginPath();
        ctx.moveTo(8, 8);
        ctx.lineTo(s - 8, s - 8);
        ctx.moveTo(s - 8, 8);
        ctx.lineTo(8, s - 8);
        ctx.stroke();
      });
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.05 });
      break;
    }

    case 'neon_floor': {
      const tex = makeCanvasTexture(
        256,
        (ctx, s) => {
          ctx.fillStyle = '#090e1a';
          ctx.fillRect(0, 0, s, s);
          ctx.strokeStyle = 'rgba(6, 182, 212, 0.35)';
          ctx.lineWidth = 2;
          ctx.strokeRect(0, 0, s, s);
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.16)';
          ctx.beginPath();
          ctx.moveTo(s / 2, 0);
          ctx.lineTo(s / 2, s);
          ctx.moveTo(0, s / 2);
          ctx.lineTo(s, s / 2);
          ctx.stroke();
        },
        repeat
      );
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.32, metalness: 0.65 });
      break;
    }

    case 'cyber_wall':
    case 'cyber_pillar': {
      const tex = makeCanvasTexture(128, (ctx, s) => {
        ctx.fillStyle = '#111827';
        ctx.fillRect(0, 0, s, s);
        ctx.strokeStyle = emissiveHex || '#06b6d4';
        ctx.lineWidth = 3;
        ctx.strokeRect(4, 4, s - 8, s - 8);
      });
      mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.35,
        metalness: 0.7,
        emissive: emissiveHex ? new THREE.Color(emissiveHex) : new THREE.Color('#000000'),
        emissiveIntensity: emissiveHex ? 0.25 : 0
      });
      break;
    }

    case 'energy_glass': {
      mat = new THREE.MeshStandardMaterial({
        color: emissiveHex || '#22d3ee',
        emissive: emissiveHex || '#22d3ee',
        emissiveIntensity: 0.65,
        transparent: true,
        opacity: 0.65,
        roughness: 0.15,
        metalness: 0.2
      });
      break;
    }
  }

  materialCache.set(key, mat);
  return mat;
}
