import * as THREE from 'three';
import { SKINS } from '@shared/weapons';
import type { PlayerNetSnapshot } from '@shared/types';
import { buildWeaponMesh } from './weaponModels';

export interface RemoteAvatar {
  id: string;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  weaponMount: THREE.Group;
  currentWeaponId: string;
  currentSkinId: string;
  targetPos: THREE.Vector3;
  targetYaw: number;
  targetPitch: number;
  walkPhase: number;
  labelSprite: THREE.Sprite;
  labelCtx: CanvasRenderingContext2D;
  labelTex: THREE.CanvasTexture;
  lastLabelText: string;
}

function makeNameSprite(): { sprite: THREE.Sprite; ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.6, 0.4, 1);
  sprite.position.set(0, 2.22, 0);
  return { sprite, ctx, tex };
}

export function createRemoteAvatar(snap: PlayerNetSnapshot): RemoteAvatar {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const skin = SKINS.find((s) => s.id === snap.operatorSkin) || SKINS.find((s) => s.type === 'operator')!;
  const teamGlow = snap.team === 'alpha' ? '#38bdf8' : snap.team === 'omega' ? '#f43f5e' : '#f59e0b';

  const armorMat = new THREE.MeshStandardMaterial({ color: skin.primaryColor, roughness: 0.45, metalness: 0.45 });
  const trimMat = new THREE.MeshStandardMaterial({
    color: skin.secondaryColor,
    emissive: new THREE.Color(teamGlow),
    emissiveIntensity: 0.4,
    roughness: 0.35
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.6 });

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.32), armorMat);
  torso.position.set(0, 1.02, 0);
  torso.castShadow = true;
  bodyGroup.add(torso);

  // Tactical chest plate
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.36), trimMat);
  chest.position.set(0, 1.08, 0);
  bodyGroup.add(chest);

  // Arms
  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.18), armorMat);
  leftArm.position.set(-0.36, 1.02, -0.1);
  leftArm.rotation.x = 0.6;
  bodyGroup.add(leftArm);

  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.18), armorMat);
  rightArm.position.set(0.36, 1.02, -0.12);
  rightArm.rotation.x = 0.75;
  bodyGroup.add(rightArm);

  // Legs
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.68, 0.22), darkMat);
  leftLeg.position.set(-0.15, 0.34, 0);
  leftLeg.castShadow = true;
  bodyGroup.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.68, 0.22), darkMat);
  rightLeg.position.set(0.15, 0.34, 0);
  rightLeg.castShadow = true;
  bodyGroup.add(rightLeg);

  // Head & Visor
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.56, 0);
  const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.36), armorMat);
  helmet.castShadow = true;
  headGroup.add(helmet);

  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 0.12, 0.06),
    new THREE.MeshBasicMaterial({ color: teamGlow })
  );
  visor.position.set(0, 0.02, -0.17);
  headGroup.add(visor);
  bodyGroup.add(headGroup);

  // Weapon mount
  const weaponMount = new THREE.Group();
  weaponMount.position.set(0.26, 1.12, -0.32);
  const weaponMesh = buildWeaponMesh(snap.weaponId, snap.weaponSkin);
  weaponMesh.scale.setScalar(1.25);
  weaponMount.add(weaponMesh);
  bodyGroup.add(weaponMount);

  const { sprite, ctx, tex } = makeNameSprite();
  root.add(sprite);

  root.position.set(snap.x, snap.y, snap.z);
  root.rotation.y = snap.yaw;

  const avatar: RemoteAvatar = {
    id: snap.id,
    root,
    bodyGroup,
    headGroup,
    leftLeg,
    rightLeg,
    weaponMount,
    currentWeaponId: snap.weaponId,
    currentSkinId: snap.weaponSkin,
    targetPos: new THREE.Vector3(snap.x, snap.y, snap.z),
    targetYaw: snap.yaw,
    targetPitch: snap.pitch,
    walkPhase: 0,
    labelSprite: sprite,
    labelCtx: ctx,
    labelTex: tex,
    lastLabelText: ''
  };

  updateAvatarLabel(avatar, snap, false);
  return avatar;
}

export function updateAvatarLabel(avatar: RemoteAvatar, snap: PlayerNetSnapshot, isFriendly: boolean) {
  const key = `${snap.username}_${snap.health}_${snap.team}_${isFriendly}`;
  if (avatar.lastLabelText === key) return;
  avatar.lastLabelText = key;

  const ctx = avatar.labelCtx;
  ctx.clearRect(0, 0, 256, 64);
  ctx.fillStyle = 'rgba(7, 11, 20, 0.72)';
  ctx.fillRect(16, 8, 224, 46);

  ctx.font = 'bold 20px Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = isFriendly ? '#38bdf8' : '#f87171';
  ctx.fillText(snap.username.slice(0, 14), 128, 30);

  // Health bar
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.fillRect(36, 40, 184, 7);
  ctx.fillStyle = isFriendly ? '#22d3ee' : '#ef4444';
  ctx.fillRect(36, 40, Math.max(0, (snap.health / 100) * 184), 7);

  avatar.labelTex.needsUpdate = true;
}

export function updateRemoteAvatar(
  avatar: RemoteAvatar,
  snap: PlayerNetSnapshot,
  dt: number,
  isFriendly: boolean
) {
  avatar.root.visible = snap.alive;
  if (!snap.alive) return;

  avatar.targetPos.set(snap.x, snap.y, snap.z);
  const moveDist = avatar.root.position.distanceTo(avatar.targetPos);
  avatar.root.position.lerp(avatar.targetPos, Math.min(1, dt * 15));

  // Smooth yaw interpolation
  let diff = snap.yaw - avatar.root.rotation.y;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  avatar.root.rotation.y += diff * Math.min(1, dt * 16);

  // Crouch scale & head pitch
  const targetScaleY = snap.crouching ? 0.68 : 1.0;
  avatar.bodyGroup.scale.y += (targetScaleY - avatar.bodyGroup.scale.y) * Math.min(1, dt * 14);
  avatar.headGroup.rotation.x = snap.pitch * 0.6;
  avatar.weaponMount.rotation.x = snap.pitch * 0.75;

  // Leg swing when moving
  if (moveDist > 0.03) {
    avatar.walkPhase += dt * (snap.sprinting ? 14 : 9);
    avatar.leftLeg.rotation.x = Math.sin(avatar.walkPhase) * 0.55;
    avatar.rightLeg.rotation.x = -Math.sin(avatar.walkPhase) * 0.55;
  } else {
    avatar.leftLeg.rotation.x *= 0.8;
    avatar.rightLeg.rotation.x *= 0.8;
  }

  // Swap weapon mesh if player switched weapon
  if (avatar.currentWeaponId !== snap.weaponId || avatar.currentSkinId !== snap.weaponSkin) {
    avatar.currentWeaponId = snap.weaponId;
    avatar.currentSkinId = snap.weaponSkin;
    avatar.weaponMount.clear();
    const m = buildWeaponMesh(snap.weaponId, snap.weaponSkin);
    m.scale.setScalar(1.25);
    avatar.weaponMount.add(m);
  }

  updateAvatarLabel(avatar, snap, isFriendly);
}
