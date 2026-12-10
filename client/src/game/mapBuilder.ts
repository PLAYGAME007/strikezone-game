import * as THREE from 'three';
import type RAPIER_TYPE from '@dimforge/rapier3d-compat';
import { getMovingPlatformPosition } from '@shared/maps';
import type { MapDefinition, MovingPlatformDef } from '@shared/types';
import { getStyleMaterial } from './textures';

export interface BuiltMapScene {
  group: THREE.Group;
  world: RAPIER_TYPE.World;
  movingPlatformHandles: {
    def: MovingPlatformDef;
    mesh: THREE.Mesh;
    body: RAPIER_TYPE.RigidBody;
  }[];
  dispose: () => void;
}

export function buildMapAndPhysics(
  RAPIER: typeof RAPIER_TYPE,
  scene: THREE.Scene,
  map: MapDefinition,
  shadowsEnabled: boolean
): BuiltMapScene {
  const group = new THREE.Group();
  const world = new RAPIER.World({ x: 0, y: -22.0, z: 0 });

  // Sky dome gradient
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 4;
  skyCanvas.height = 256;
  const sctx = skyCanvas.getContext('2d')!;
  const grad = sctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, map.skyTop);
  grad.addColorStop(1, map.skyBottom);
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 4, 256);
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  scene.background = skyTex;
  scene.fog = new THREE.FogExp2(map.fogColor, map.fogDensity);

  // Lighting
  const hemi = new THREE.HemisphereLight(map.ambientColor, '#1e293b', map.ambientIntensity);
  group.add(hemi);

  const sun = new THREE.DirectionalLight(map.sunColor, map.sunIntensity);
  sun.position.set(map.sunPos.x, map.sunPos.y, map.sunPos.z);
  if (shadowsEnabled) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 160;
    const d = 55;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
  }
  group.add(sun);

  for (const pl of map.pointLights) {
    const light = new THREE.PointLight(pl.color, pl.intensity, pl.distance, 1.5);
    light.position.set(pl.x, pl.y, pl.z);
    group.add(light);
  }

  // Floor Mesh + Rapier Static Ground
  const floorW = map.bounds.halfWidth * 2 + 4;
  const floorD = map.bounds.halfDepth * 2 + 4;
  const floorGeo = new THREE.BoxGeometry(floorW, 1, floorD);
  const floorMat = getStyleMaterial(map.floorStyle, undefined, 18);
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(0, -0.5, 0);
  floorMesh.receiveShadow = shadowsEnabled;
  group.add(floorMesh);

  const floorBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(floorW * 0.5, 0.5, floorD * 0.5), floorBody);

  // Static map boxes
  for (const b of map.boxes) {
    const geo = new THREE.BoxGeometry(b.w, b.h, b.d);
    const mat = getStyleMaterial(b.style, b.emissive, 1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(b.x, b.y, b.z);
    mesh.castShadow = shadowsEnabled && !b.noShadow;
    mesh.receiveShadow = shadowsEnabled;
    group.add(mesh);

    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(b.x, b.y, b.z));
    world.createCollider(RAPIER.ColliderDesc.cuboid(b.w * 0.5, b.h * 0.5, b.d * 0.5), body);
  }

  // Moving platforms (Kinematic Position-Based)
  const movingPlatformHandles: BuiltMapScene['movingPlatformHandles'] = [];
  for (const plat of map.movingPlatforms) {
    const pos = getMovingPlatformPosition(plat, 0);
    const geo = new THREE.BoxGeometry(plat.w, plat.h, plat.d);
    const mat = getStyleMaterial('cyber_wall', plat.emissive, 1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos.x, pos.y, pos.z);
    mesh.castShadow = shadowsEnabled;
    mesh.receiveShadow = shadowsEnabled;
    group.add(mesh);

    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y, pos.z)
    );
    world.createCollider(RAPIER.ColliderDesc.cuboid(plat.w * 0.5, plat.h * 0.5, plat.d * 0.5), body);

    movingPlatformHandles.push({ def: plat, mesh, body });
  }

  scene.add(group);

  return {
    group,
    world,
    movingPlatformHandles,
    dispose: () => {
      scene.remove(group);
      skyTex.dispose();
      world.free();
    }
  };
}
