import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { getMovingPlatformPosition, MAPS } from '@shared/maps';
import { WEAPONS } from '@shared/weapons';
import type {
  GameSnapshotPayload,
  MapId,
  PlayerNetSnapshot,
  RoomStatePayload,
  ShotPayload,
  ShotVisualBroadcast,
  TeamId,
  WeaponId
} from '@shared/types';
import { soundEngine } from '../audio/soundEngine';
import { buildMapAndPhysics, type BuiltMapScene } from './mapBuilder';
import { createRemoteAvatar, updateRemoteAvatar, type RemoteAvatar } from './playerAvatar';
import { createFirstPersonViewModel, type WeaponViewModel } from './weaponModels';

export interface GameSettings {
  sensitivity: number;
  fov: number;
  sfxVolume: number;
  musicVolume: number;
  quality: 'high' | 'medium' | 'low';
  forceTouch: boolean;
  invertY: boolean;
}

export interface HudCallbacks {
  onHudUpdate: (data: {
    health: number;
    shield: number;
    mag: number;
    reserve: number;
    weaponId: WeaponId;
    reloading: boolean;
    spreadPx: number;
    ads: boolean;
    sniperScoped: boolean;
    alive: boolean;
    respawnSec: number;
    scoreboardOpen: boolean;
  }) => void;
  onShoot: (payload: ShotPayload) => void;
  onReload: () => void;
  onMoveSync: (state: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    crouching: boolean;
    sprinting: boolean;
    ads: boolean;
    weaponId: WeaponId;
  }) => void;
  onPauseToggle: () => void;
  onPointerLockChange: (locked: boolean) => void;
}

interface TracerEffect {
  line: THREE.Line;
  life: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

export class FpsEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rapierReady = false;
  private builtMap: BuiltMapScene | null = null;
  private currentMapId: MapId = 'abandoned_city';

  private settings: GameSettings;
  private callbacks: HudCallbacks | null = null;

  private mode: 'menu' | 'playing' = 'menu';
  private paused = false;
  private animId = 0;
  private lastFrameMs = performance.now();
  private menuOrbitAngle = 0;

  // Match & Local Player State
  private localPlayerId = '';
  private localTeam: TeamId = 'ffa';
  private primaryWeapon: WeaponId = 'assault_rifle';
  private secondaryWeapon: WeaponId = 'pistol';
  private activeWeapon: WeaponId = 'assault_rifle';
  private weaponSkin = 'weapon_obsidian';
  private ammoState: Record<WeaponId, { mag: number; reserve: number }> = {
    assault_rifle: { mag: 30, reserve: 150 },
    smg: { mag: 36, reserve: 180 },
    shotgun: { mag: 8, reserve: 40 },
    sniper: { mag: 5, reserve: 25 },
    pistol: { mag: 14, reserve: 84 }
  };

  private playerBody: RAPIER.RigidBody | null = null;
  private playerCollider: RAPIER.Collider | null = null;
  private charController: RAPIER.KinematicCharacterController | null = null;
  private feetPos = new THREE.Vector3(0, 1.2, 0);
  private verticalVel = 0;
  private grounded = false;
  private yaw = 0;
  private pitch = 0;
  private recoilPitchOffset = 0;
  private recoilYawOffset = 0;
  private crouching = false;
  private sprinting = false;
  private ads = false;
  private alive = true;
  private respawnCountdown = 0;
  private health = 100;
  private shield = 50;
  private currentEyeHeight = 1.58;
  private walkBobPhase = 0;
  private footstepAccum = 0;

  // Shooting & Reload
  private isFiringHeld = false;
  private semiAutoReleased = true;
  private lastShotMs = 0;
  private reloadingUntilMs = 0;
  private shotSeq = 0;
  private muzzleFlashUntilMs = 0;
  private weaponKickZ = 0;
  private weaponKickPitch = 0;
  private weaponSwitchDip = 0;
  private viewModel: WeaponViewModel | null = null;

  // Input state
  private keys = new Set<string>();
  private touchMove = { x: 0, y: 0, sprinting: false };
  private touchFiring = false;
  private pointerLocked = false;
  private matchStartEpochMs = Date.now();
  private lastNetSyncMs = 0;

  // Remote Players & Effects
  private remoteAvatars = new Map<string, RemoteAvatar>();
  private latestSnapshots: PlayerNetSnapshot[] = [];
  private tracers: TracerEffect[] = [];
  private sparks: SparkParticle[] = [];

  constructor(canvas: HTMLCanvasElement, settings: GameSettings) {
    this.canvas = canvas;
    this.settings = settings;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: settings.quality !== 'low',
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(this.getTargetPixelRatio());
    this.renderer.shadowMap.enabled = settings.quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.camera = new THREE.PerspectiveCamera(settings.fov, window.innerWidth / window.innerHeight, 0.08, 420);
    this.scene.add(this.camera);

    this.bindEvents();
  }

  public async init(onProgress?: (pct: number, msg: string) => void) {
    onProgress?.(35, 'Loading Rapier3D WASM Physics...');
    await RAPIER.init();
    this.rapierReady = true;
    onProgress?.(75, 'Building 3D Arena Preview...');
    this.loadMap('abandoned_city');
    onProgress?.(100, 'Ready for Deployment');
    this.startLoop();
  }

  private getTargetPixelRatio(): number {
    const maxDpr = this.settings.quality === 'high' ? 2 : this.settings.quality === 'medium' ? 1.5 : 1;
    return Math.min(window.devicePixelRatio || 1, maxDpr);
  }

  public applySettings(settings: GameSettings) {
    this.settings = settings;
    this.renderer.setPixelRatio(this.getTargetPixelRatio());
    const wantShadows = settings.quality === 'high';
    if (this.renderer.shadowMap.enabled !== wantShadows) {
      this.renderer.shadowMap.enabled = wantShadows;
      this.loadMap(this.currentMapId);
    }
    this.camera.fov = settings.fov;
    this.camera.updateProjectionMatrix();
  }

  public setCallbacks(cb: HudCallbacks) {
    this.callbacks = cb;
  }

  public previewMap(mapId: MapId) {
    this.mode = 'menu';
    this.exitPointerLock();
    this.clearMatchActors();
    this.loadMap(mapId);
  }

  private loadMap(mapId: MapId) {
    if (!this.rapierReady) return;
    if (this.builtMap) {
      this.builtMap.dispose();
      this.builtMap = null;
    }
    this.currentMapId = mapId;
    this.builtMap = buildMapAndPhysics(RAPIER, this.scene, MAPS[mapId], this.settings.quality === 'high');
  }

  public startMatch(room: RoomStatePayload, localPlayerId: string) {
    this.localPlayerId = localPlayerId;
    const me = room.players.find((p) => p.id === localPlayerId);
    this.localTeam = me?.team || 'ffa';
    this.primaryWeapon = me?.weaponPrimary || 'assault_rifle';
    this.secondaryWeapon = me?.weaponSecondary || 'pistol';
    this.activeWeapon = this.primaryWeapon;
    this.weaponSkin = me?.weaponSkin || 'weapon_obsidian';

    for (const id of Object.keys(this.ammoState) as WeaponId[]) {
      this.ammoState[id] = { mag: WEAPONS[id].magSize, reserve: WEAPONS[id].reserveMax };
    }

    this.clearMatchActors();
    this.loadMap(room.mapId);
    this.matchStartEpochMs = room.matchStartEpochMs || Date.now();
    this.mode = 'playing';
    this.paused = false;
    this.alive = true;
    this.health = 100;
    this.shield = 50;
    this.reloadingUntilMs = 0;

    // Create local player physics character controller
    if (this.builtMap) {
      const world = this.builtMap.world;
      const map = MAPS[room.mapId];
      const sp = map.spawns.find((s) => (this.localTeam === 'ffa' ? true : s.team === this.localTeam)) || map.spawns[0];
      this.feetPos.set(sp.x, sp.y, sp.z);
      this.yaw = sp.yaw;
      this.pitch = 0;

      this.playerBody = world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(sp.x, sp.y + 0.86, sp.z)
      );
      this.playerCollider = world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.36), this.playerBody);
      this.charController = world.createCharacterController(0.03);
      this.charController.enableAutostep(0.65, 0.32, true);
      this.charController.enableSnapToGround(0.35);
      this.charController.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
      this.charController.setSlideEnabled(true);
    }

    this.rebuildViewModel();
  }

  public stopMatch() {
    this.mode = 'menu';
    this.paused = false;
    this.isFiringHeld = false;
    this.touchFiring = false;
    this.ads = false;
    this.exitPointerLock();
    this.clearMatchActors();
    if (this.viewModel) {
      this.camera.remove(this.viewModel.root);
      this.viewModel = null;
    }
  }

  private clearMatchActors() {
    for (const av of this.remoteAvatars.values()) {
      this.scene.remove(av.root);
    }
    this.remoteAvatars.clear();
    this.latestSnapshots = [];
    for (const tr of this.tracers) this.scene.remove(tr.line);
    this.tracers = [];
    for (const sp of this.sparks) this.scene.remove(sp.mesh);
    this.sparks = [];
    this.playerBody = null;
    this.playerCollider = null;
    if (this.charController && this.builtMap) {
      try {
        this.builtMap.world.removeCharacterController(this.charController);
      } catch {
        // ignore
      }
    }
    this.charController = null;
  }

  private rebuildViewModel() {
    if (this.viewModel) {
      this.camera.remove(this.viewModel.root);
    }
    this.viewModel = createFirstPersonViewModel(this.activeWeapon, this.weaponSkin);
    this.viewModel.root.position.set(0.24, -0.22, -0.44);
    this.camera.add(this.viewModel.root);
    this.weaponSwitchDip = 0.18;
  }

  public switchWeapon(slot: 1 | 2 | 'toggle') {
    if (this.mode !== 'playing' || !this.alive) return;
    let next: WeaponId = this.activeWeapon;
    if (slot === 1) next = this.primaryWeapon;
    else if (slot === 2) next = this.secondaryWeapon;
    else next = this.activeWeapon === this.primaryWeapon ? this.secondaryWeapon : this.primaryWeapon;

    if (next !== this.activeWeapon) {
      this.activeWeapon = next;
      this.reloadingUntilMs = 0;
      this.ads = false;
      this.rebuildViewModel();
    }
  }

  public triggerReload() {
    if (this.mode !== 'playing' || !this.alive) return;
    const wpn = WEAPONS[this.activeWeapon];
    const ammo = this.ammoState[this.activeWeapon];
    const now = performance.now();
    if (now < this.reloadingUntilMs || ammo.mag >= wpn.magSize || ammo.reserve <= 0) return;

    this.reloadingUntilMs = now + wpn.reloadTimeMs;
    this.ads = false;
    soundEngine.playReload();
    this.callbacks?.onReload();
  }

  public syncAmmo(weaponId: WeaponId, mag: number, reserve: number, reloadDone?: boolean) {
    this.ammoState[weaponId] = { mag, reserve };
    if (reloadDone) {
      this.reloadingUntilMs = 0;
    }
  }

  public applyRespawn(data: { x: number; y: number; z: number; yaw: number; weaponId: WeaponId; ammo: { mag: number; reserve: number } }) {
    this.alive = true;
    this.health = 100;
    this.shield = 50;
    this.verticalVel = 0;
    this.reloadingUntilMs = 0;
    this.feetPos.set(data.x, data.y, data.z);
    this.yaw = data.yaw;
    this.pitch = 0;
    if (this.playerBody) {
      this.playerBody.setNextKinematicTranslation({ x: data.x, y: data.y + 0.86, z: data.z });
    }
    this.activeWeapon = data.weaponId;
    this.ammoState[data.weaponId] = { ...data.ammo };
    this.rebuildViewModel();
  }

  public applySnapshot(snapshot: GameSnapshotPayload) {
    this.latestSnapshots = snapshot.players;
    const seen = new Set<string>();

    for (const p of snapshot.players) {
      if (p.id === this.localPlayerId) {
        this.health = p.health;
        this.shield = p.shield;
        if (!p.alive && this.alive) {
          this.alive = false;
          this.respawnCountdown = 2.6;
          this.isFiringHeld = false;
          this.ads = false;
        }
        continue;
      }
      seen.add(p.id);
      if (!this.remoteAvatars.has(p.id)) {
        const av = createRemoteAvatar(p);
        this.remoteAvatars.set(p.id, av);
        this.scene.add(av.root);
      }
    }

    for (const [id, av] of this.remoteAvatars.entries()) {
      if (!seen.has(id)) {
        this.scene.remove(av.root);
        this.remoteAvatars.delete(id);
      }
    }
  }

  public spawnShotVisual(visual: ShotVisualBroadcast) {
    const start = new THREE.Vector3(visual.origin.x, visual.origin.y, visual.origin.z);
    const end = new THREE.Vector3(visual.endPoint.x, visual.endPoint.y, visual.endPoint.z);

    if (visual.shooterId === this.localPlayerId && this.viewModel) {
      this.viewModel.muzzleAnchor.getWorldPosition(start);
    } else if (visual.shooterId !== this.localPlayerId) {
      const dist = start.distanceTo(this.camera.position);
      const atten = Math.max(0, 1 - dist / 58);
      soundEngine.playGunshot(visual.weaponId, atten * 0.7);
    }

    // Bullet Tracer
    const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
    const mat = new THREE.LineBasicMaterial({
      color: visual.weaponId === 'sniper' ? '#38bdf8' : '#fde047',
      transparent: true,
      opacity: 0.85
    });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.tracers.push({ line, life: 0.11 });

    // Impact sparks
    if (visual.hitMaterial !== 'none') {
      const color = visual.hitMaterial === 'player' ? '#ef4444' : '#fbbf24';
      const count = this.settings.quality === 'low' ? 2 : 5;
      for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.05, 0.05, 0.05),
          new THREE.MeshBasicMaterial({ color })
        );
        mesh.position.copy(end);
        this.scene.add(mesh);
        this.sparks.push({
          mesh,
          vel: new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 4.5, (Math.random() - 0.5) * 6),
          life: 0.25 + Math.random() * 0.15
        });
      }
    }
  }

  public getLocalPlayerPosition(): { x: number; z: number; yaw: number } {
    return { x: this.feetPos.x, z: this.feetPos.z, yaw: this.yaw };
  }

  public getLatestSnapshots(): PlayerNetSnapshot[] {
    return this.latestSnapshots;
  }

  public requestPointerLock() {
    if (this.mode === 'playing' && !this.paused && document.pointerLockElement !== this.canvas) {
      this.canvas.requestPointerLock?.();
    }
  }

  public exitPointerLock() {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  public setPaused(p: boolean) {
    this.paused = p;
    if (p) {
      this.isFiringHeld = false;
      this.ads = false;
      this.exitPointerLock();
    }
  }

  // Mobile Touch API
  public setTouchMove(x: number, y: number, sprinting: boolean) {
    this.touchMove.x = x;
    this.touchMove.y = y;
    this.touchMove.sprinting = sprinting;
  }

  public addTouchLook(dx: number, dy: number) {
    if (this.mode !== 'playing' || this.paused || !this.alive) return;
    const sens = 0.0042 * this.settings.sensitivity * (this.ads ? 0.55 : 1);
    const ySign = this.settings.invertY ? 1 : -1;
    this.yaw -= dx * sens;
    this.pitch = Math.max(-1.48, Math.min(1.48, this.pitch + dy * sens * ySign));
  }

  public setTouchFire(firing: boolean) {
    this.touchFiring = firing;
    if (!firing) this.semiAutoReleased = true;
  }

  public toggleTouchAds() {
    this.ads = !this.ads;
  }

  public triggerTouchJump() {
    if (this.grounded && this.alive && !this.paused) {
      this.verticalVel = 8.4;
      this.grounded = false;
      soundEngine.playJump();
    }
  }

  public toggleCrouch() {
    if (this.mode === 'playing' && this.alive) {
      this.crouching = !this.crouching;
    }
  }

  private bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.callbacks?.onPointerLockChange(this.pointerLocked);
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked || this.mode !== 'playing' || this.paused || !this.alive) return;
      const sens = 0.0022 * this.settings.sensitivity * (this.ads ? 0.52 : 1);
      const ySign = this.settings.invertY ? 1 : -1;
      this.yaw -= e.movementX * sens;
      this.pitch = Math.max(-1.48, Math.min(1.48, this.pitch + e.movementY * sens * ySign));
    });

    window.addEventListener('mousedown', (e) => {
      if (this.mode !== 'playing' || this.paused) return;
      if (!this.pointerLocked && !this.settings.forceTouch && e.target === this.canvas) {
        this.requestPointerLock();
        return;
      }
      if (!this.pointerLocked) return;
      if (e.button === 0) {
        this.isFiringHeld = true;
      } else if (e.button === 2) {
        this.ads = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.isFiringHeld = false;
        this.semiAutoReleased = true;
      } else if (e.button === 2) {
        this.ads = false;
      }
    });

    window.addEventListener('contextmenu', (e) => {
      if (this.mode === 'playing') e.preventDefault();
    });

    window.addEventListener('wheel', (e) => {
      if (this.mode !== 'playing' || this.paused) return;
      if (Math.abs(e.deltaY) > 4) this.switchWeapon('toggle');
    });

    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (this.mode !== 'playing') return;

      if (e.code === 'Escape' || e.code === 'KeyP') {
        this.callbacks?.onPauseToggle();
        return;
      }
      if (this.paused) return;

      if (e.code === 'KeyC') {
        this.crouching = !this.crouching;
      } else if (e.code === 'KeyR') {
        this.triggerReload();
      } else if (e.code === 'Digit1') {
        this.switchWeapon(1);
      } else if (e.code === 'Digit2') {
        this.switchWeapon(2);
      } else if (e.code === 'KeyQ') {
        this.switchWeapon('toggle');
      } else if (e.code === 'Space' && this.grounded && this.alive) {
        this.verticalVel = 8.4;
        this.grounded = false;
        soundEngine.playJump();
      } else if (e.code === 'Tab') {
        e.preventDefault();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  private startLoop() {
    const loop = (now: number) => {
      this.animId = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this.lastFrameMs) / 1000);
      this.lastFrameMs = now;
      this.update(dt, now);
      this.renderer.render(this.scene, this.camera);
    };
    this.animId = requestAnimationFrame(loop);
  }

  private update(dt: number, nowMs: number) {
    // Update moving platforms deterministically
    if (this.builtMap) {
      const elapsedSec = this.mode === 'playing' ? (Date.now() - this.matchStartEpochMs) / 1000 : nowMs / 1000;
      for (const mp of this.builtMap.movingPlatformHandles) {
        const pos = getMovingPlatformPosition(mp.def, elapsedSec);
        mp.mesh.position.set(pos.x, pos.y, pos.z);
        mp.body.setNextKinematicTranslation(pos);
      }
    }

    if (this.mode === 'menu') {
      this.menuOrbitAngle += dt * 0.14;
      const r = 34;
      this.camera.position.set(Math.cos(this.menuOrbitAngle) * r, 16, Math.sin(this.menuOrbitAngle) * r);
      this.camera.lookAt(0, 2, 0);
      return;
    }

    // Update remote avatars interpolation
    for (const snap of this.latestSnapshots) {
      if (snap.id === this.localPlayerId) continue;
      const av = this.remoteAvatars.get(snap.id);
      if (av) {
        const isFriendly = this.localTeam !== 'ffa' && snap.team === this.localTeam;
        updateRemoteAvatar(av, snap, dt, isFriendly);
      }
    }

    // Update tracers & sparks
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].life -= dt;
      if (this.tracers[i].life <= 0) {
        this.scene.remove(this.tracers[i].line);
        this.tracers.splice(i, 1);
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      sp.vel.y -= 16 * dt;
      sp.mesh.position.addScaledVector(sp.vel, dt);
      if (sp.life <= 0) {
        this.scene.remove(sp.mesh);
        this.sparks.splice(i, 1);
      }
    }

    if (!this.alive) {
      this.respawnCountdown = Math.max(0, this.respawnCountdown - dt);
    }

    if (!this.paused && this.alive) {
      this.updateLocalMovement(dt);
      this.updateWeaponAndShooting(dt, nowMs);
    }

    // Smooth camera & viewmodel update
    const targetEye = this.crouching ? 1.02 : 1.58;
    this.currentEyeHeight += (targetEye - this.currentEyeHeight) * Math.min(1, dt * 12);

    const wpn = WEAPONS[this.activeWeapon];
    const targetFov = this.ads ? wpn.adsFov : this.sprinting ? this.settings.fov + 6 : this.settings.fov;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 14);
      this.camera.updateProjectionMatrix();
    }

    // Recover recoil smoothly
    this.recoilPitchOffset *= Math.pow(0.015, dt);
    this.recoilYawOffset *= Math.pow(0.015, dt);

    const euler = new THREE.Euler(
      Math.max(-1.52, Math.min(1.52, this.pitch + this.recoilPitchOffset)),
      this.yaw + this.recoilYawOffset,
      0,
      'YXZ'
    );
    this.camera.quaternion.setFromEuler(euler);
    this.camera.position.set(this.feetPos.x, this.feetPos.y + this.currentEyeHeight, this.feetPos.z);

    // Sync to server at ~25Hz
    if (nowMs - this.lastNetSyncMs >= 40) {
      this.lastNetSyncMs = nowMs;
      this.callbacks?.onMoveSync({
        x: this.feetPos.x,
        y: this.feetPos.y,
        z: this.feetPos.z,
        yaw: this.yaw,
        pitch: this.pitch,
        crouching: this.crouching,
        sprinting: this.sprinting,
        ads: this.ads,
        weaponId: this.activeWeapon
      });
    }

    const ammo = this.ammoState[this.activeWeapon];
    const reloading = nowMs < this.reloadingUntilMs;
    const baseSpread = this.ads ? wpn.spreadAds : wpn.spreadHip;
    const spreadPx = Math.round(6 + baseSpread * 380 + (this.sprinting ? 8 : 0));

    this.callbacks?.onHudUpdate({
      health: this.health,
      shield: this.shield,
      mag: ammo.mag,
      reserve: ammo.reserve,
      weaponId: this.activeWeapon,
      reloading,
      spreadPx,
      ads: this.ads,
      sniperScoped: this.ads && this.activeWeapon === 'sniper',
      alive: this.alive,
      respawnSec: this.respawnCountdown,
      scoreboardOpen: this.keys.has('Tab')
    });
  }

  private updateLocalMovement(dt: number) {
    if (!this.builtMap || !this.playerBody || !this.playerCollider || !this.charController) return;

    let moveForward = 0;
    let moveRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveRight -= 1;

    moveForward += this.touchMove.y;
    moveRight += this.touchMove.x;

    const inputLen = Math.hypot(moveForward, moveRight);
    if (inputLen > 1) {
      moveForward /= inputLen;
      moveRight /= inputLen;
    }

    const wantsSprint =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchMove.sprinting) &&
      moveForward > 0.2 &&
      !this.crouching &&
      !this.ads;
    this.sprinting = wantsSprint;

    const wpn = WEAPONS[this.activeWeapon];
    let speed = this.crouching ? 3.8 : this.sprinting ? 9.4 : 6.4;
    if (this.ads) speed *= 0.68;
    speed *= wpn.moveSpeedMult;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const dirX = -sinY * moveForward + cosY * moveRight;
    const dirZ = -cosY * moveForward - sinY * moveRight;

    // Gravity
    this.verticalVel -= 22.0 * dt;
    const desired = {
      x: dirX * speed * dt,
      y: this.verticalVel * dt,
      z: dirZ * speed * dt
    };

    this.builtMap.world.step();
    this.charController.computeColliderMovement(this.playerCollider, desired);
    const corrected = this.charController.computedMovement();
    this.grounded = this.charController.computedGrounded();
    if (this.grounded && this.verticalVel < 0) {
      this.verticalVel = -0.5;
    }

    const cur = this.playerBody.translation();
    const nx = cur.x + corrected.x;
    const ny = cur.y + corrected.y;
    const nz = cur.z + corrected.z;
    this.playerBody.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.feetPos.set(nx, ny - 0.86, nz);

    // Footstep sound & walk bob
    if (this.grounded && inputLen > 0.2) {
      this.walkBobPhase += dt * (this.sprinting ? 13 : 8.5);
      this.footstepAccum += dt;
      const interval = this.sprinting ? 0.31 : this.crouching ? 0.56 : 0.43;
      if (this.footstepAccum >= interval) {
        this.footstepAccum = 0;
        soundEngine.playFootstep(this.sprinting);
      }
    } else {
      this.footstepAccum = 0.2;
    }
  }

  private updateWeaponAndShooting(dt: number, nowMs: number) {
    const wpn = WEAPONS[this.activeWeapon];
    const ammo = this.ammoState[this.activeWeapon];
    const reloading = nowMs < this.reloadingUntilMs;

    const triggerActive = this.isFiringHeld || this.touchFiring;
    if (
      triggerActive &&
      !reloading &&
      (wpn.automatic || this.semiAutoReleased) &&
      nowMs - this.lastShotMs >= wpn.fireRateMs
    ) {
      if (ammo.mag > 0) {
        this.lastShotMs = nowMs;
        this.semiAutoReleased = false;
        ammo.mag -= 1;
        this.shotSeq += 1;

        soundEngine.playGunshot(this.activeWeapon, 1);
        this.muzzleFlashUntilMs = nowMs + 48;
        this.weaponKickZ = 0.08;
        this.weaponKickPitch = 0.14;

        // Calculate spread-adjusted direction from camera
        const spread = this.ads ? wpn.spreadAds : wpn.spreadHip;
        const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
        if (spread > 0) {
          forward.x += (Math.random() - 0.5) * spread * 2;
          forward.y += (Math.random() - 0.5) * spread * 2;
          forward.z += (Math.random() - 0.5) * spread * 2;
          forward.normalize();
        }

        const origin = {
          x: this.feetPos.x,
          y: this.feetPos.y + this.currentEyeHeight,
          z: this.feetPos.z
        };

        this.callbacks?.onShoot({
          weaponId: this.activeWeapon,
          origin,
          direction: { x: forward.x, y: forward.y, z: forward.z },
          ads: this.ads,
          seq: this.shotSeq
        });

        // Recoil kick
        const adsMult = this.ads ? 0.62 : 1.0;
        this.recoilPitchOffset += wpn.recoilPitch * adsMult;
        this.recoilYawOffset += (Math.random() - 0.5) * wpn.recoilYaw * 2 * adsMult;

        if (ammo.mag === 0 && ammo.reserve > 0) {
          this.triggerReload();
        }
      } else if (ammo.reserve > 0) {
        this.triggerReload();
      }
    }

    // Animate viewmodel
    if (this.viewModel) {
      this.viewModel.root.visible = !(this.ads && this.activeWeapon === 'sniper');
      const showFlash = nowMs < this.muzzleFlashUntilMs;
      this.viewModel.muzzleFlash.visible = showFlash;
      this.viewModel.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
      this.viewModel.muzzleLight.intensity = showFlash ? 3.5 : 0;

      this.weaponKickZ *= Math.pow(0.002, dt);
      this.weaponKickPitch *= Math.pow(0.002, dt);
      this.weaponSwitchDip *= Math.pow(0.005, dt);

      const bobX = Math.cos(this.walkBobPhase * 0.5) * (this.ads ? 0.002 : 0.009);
      const bobY = Math.abs(Math.sin(this.walkBobPhase)) * (this.ads ? 0.002 : 0.01);

      const targetX = this.ads ? 0 : 0.24;
      const targetY = (this.ads ? -0.14 : -0.22) - this.weaponSwitchDip - (reloading ? 0.14 : 0);
      const targetZ = (this.ads ? -0.34 : -0.44) + this.weaponKickZ;

      this.viewModel.root.position.x += (targetX + bobX - this.viewModel.root.position.x) * Math.min(1, dt * 16);
      this.viewModel.root.position.y += (targetY - bobY - this.viewModel.root.position.y) * Math.min(1, dt * 16);
      this.viewModel.root.position.z += (targetZ - this.viewModel.root.position.z) * Math.min(1, dt * 16);

      const targetRotX = this.weaponKickPitch - (reloading ? 0.65 : 0);
      const targetRotZ = reloading ? 0.45 : this.sprinting && !this.ads ? 0.24 : 0;
      this.viewModel.root.rotation.x += (targetRotX - this.viewModel.root.rotation.x) * Math.min(1, dt * 15);
      this.viewModel.root.rotation.z += (targetRotZ - this.viewModel.root.rotation.z) * Math.min(1, dt * 14);
    }
  }

  public dispose() {
    cancelAnimationFrame(this.animId);
    this.stopMatch();
    this.renderer.dispose();
  }
}
