import * as THREE from 'three';
import { SKINS } from '@shared/weapons';
import type { WeaponId } from '@shared/types';

export interface WeaponViewModel {
  root: THREE.Group;
  gunGroup: THREE.Group;
  muzzleFlash: THREE.Mesh;
  muzzleLight: THREE.PointLight;
  muzzleAnchor: THREE.Object3D;
}

export function buildWeaponMesh(weaponId: WeaponId, skinId = 'weapon_obsidian'): THREE.Group {
  const skin = SKINS.find((s) => s.id === skinId) || SKINS[0];
  const bodyMat = new THREE.MeshStandardMaterial({
    color: skin.primaryColor,
    roughness: 0.38,
    metalness: 0.72
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: skin.secondaryColor,
    roughness: 0.3,
    metalness: 0.8,
    emissive: skin.emissiveColor ? new THREE.Color(skin.emissiveColor) : new THREE.Color('#000000'),
    emissiveIntensity: skin.emissiveColor ? 0.35 : 0
  });
  const darkMetal = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5, metalness: 0.85 });

  const g = new THREE.Group();

  const addPart = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };

  if (weaponId === 'assault_rifle') {
    addPart(0.065, 0.085, 0.44, 0, 0, 0, bodyMat); // receiver
    addPart(0.032, 0.032, 0.36, 0, 0.015, -0.36, darkMetal); // barrel
    addPart(0.055, 0.055, 0.22, 0, 0.008, -0.22, accentMat); // handguard
    addPart(0.042, 0.16, 0.065, 0, -0.1, -0.05, darkMetal).rotation.x = 0.2; // mag
    addPart(0.04, 0.11, 0.05, 0, -0.085, 0.11, bodyMat).rotation.x = -0.25; // grip
    addPart(0.05, 0.075, 0.18, 0, -0.01, 0.26, bodyMat); // stock
    addPart(0.03, 0.035, 0.08, 0, 0.062, -0.02, accentMat); // red dot sight
  } else if (weaponId === 'smg') {
    addPart(0.06, 0.08, 0.3, 0, 0, 0.02, bodyMat);
    addPart(0.034, 0.034, 0.2, 0, 0.012, -0.2, darkMetal);
    addPart(0.035, 0.17, 0.045, 0, -0.11, -0.04, accentMat).rotation.x = 0.12;
    addPart(0.038, 0.095, 0.045, 0, -0.08, 0.1, bodyMat).rotation.x = -0.22;
    addPart(0.025, 0.03, 0.06, 0, 0.055, 0, accentMat);
  } else if (weaponId === 'shotgun') {
    addPart(0.075, 0.09, 0.38, 0, 0, 0.02, bodyMat);
    addPart(0.036, 0.036, 0.44, 0, 0.022, -0.35, darkMetal); // top barrel
    addPart(0.03, 0.03, 0.38, 0, -0.015, -0.32, darkMetal); // tube
    addPart(0.058, 0.05, 0.17, 0, -0.02, -0.25, accentMat); // pump
    addPart(0.05, 0.08, 0.22, 0, -0.02, 0.28, bodyMat); // stock
  } else if (weaponId === 'sniper') {
    addPart(0.065, 0.085, 0.48, 0, 0, 0.04, bodyMat);
    addPart(0.028, 0.028, 0.62, 0, 0.018, -0.48, darkMetal); // long barrel
    addPart(0.048, 0.048, 0.11, 0, 0.018, -0.78, accentMat); // muzzle brake
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.26, 12), darkMetal);
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.078, -0.02);
    g.add(scope);
    addPart(0.045, 0.08, 0.24, 0, -0.015, 0.34, bodyMat);
  } else {
    // pistol
    addPart(0.044, 0.052, 0.22, 0, 0.01, -0.02, accentMat); // slide
    addPart(0.04, 0.035, 0.2, 0, -0.02, -0.01, bodyMat); // frame
    addPart(0.036, 0.1, 0.048, 0, -0.075, 0.05, darkMetal).rotation.x = -0.24; // grip
  }

  return g;
}

export function createFirstPersonViewModel(weaponId: WeaponId, skinId: string): WeaponViewModel {
  const root = new THREE.Group();
  const gunGroup = buildWeaponMesh(weaponId, skinId);
  root.add(gunGroup);

  const muzzleZ =
    weaponId === 'sniper' ? -0.84 : weaponId === 'shotgun' ? -0.6 : weaponId === 'assault_rifle' ? -0.56 : weaponId === 'smg' ? -0.33 : -0.16;

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.018, muzzleZ);
  gunGroup.add(muzzleAnchor);

  const flashGeo = new THREE.ConeGeometry(0.06, 0.16, 6);
  flashGeo.rotateX(-Math.PI / 2);
  const flashMat = new THREE.MeshBasicMaterial({
    color: '#fde047',
    transparent: true,
    opacity: 0.9
  });
  const muzzleFlash = new THREE.Mesh(flashGeo, flashMat);
  muzzleFlash.position.set(0, 0.018, muzzleZ - 0.06);
  muzzleFlash.visible = false;
  gunGroup.add(muzzleFlash);

  const muzzleLight = new THREE.PointLight('#fbbf24', 0, 8);
  muzzleLight.position.set(0, 0.03, muzzleZ - 0.1);
  gunGroup.add(muzzleLight);

  return { root, gunGroup, muzzleFlash, muzzleLight, muzzleAnchor };
}
