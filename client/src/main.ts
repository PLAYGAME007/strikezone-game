import { MAP_LIST, MAPS } from '@shared/maps';
import { ACHIEVEMENTS } from '@shared/progression';
import { AVATARS, SKINS, WEAPON_LIST, WEAPONS } from '@shared/weapons';
import type {
  GameMode,
  GameSnapshotPayload,
  HitFeedbackPayload,
  KillFeedEntry,
  MapId,
  MatchResultPayload,
  RoomStatePayload,
  UserProfile,
  WeaponId
} from '@shared/types';
import { soundEngine } from './audio/soundEngine';
import { FpsEngine, type GameSettings } from './game/fpsEngine';
import {
  createNewGuest,
  ensureGuestOrSession,
  fetchLeaderboard,
  loginAccount,
  refreshProfile,
  registerAccount,
  saveLoadout,
  unlockSkinApi
} from './net/apiClient';
import { socketClient } from './net/socketClient';
import { drawMinimap } from './ui/minimap';
import { setupMobileControls } from './ui/mobileControls';

const SETTINGS_KEY = 'strikezone_settings_v1';

function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...defaultSettings(), ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return defaultSettings();
}

function defaultSettings(): GameSettings {
  return {
    sensitivity: 1.0,
    fov: 78,
    sfxVolume: 80,
    musicVolume: 35,
    quality: 'high',
    forceTouch: false,
    invertY: false
  };
}

function isTouchDevice(): boolean {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

function showToast(msg: string) {
  const container = document.getElementById('toast-container')!;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

class StrikezoneApp {
  private settings: GameSettings = loadSettings();
  private engine: FpsEngine;
  private profile!: UserProfile;
  private selectedMode: GameMode = 'tdm';
  private selectedMap: MapId = 'abandoned_city';
  private currentRoom: RoomStatePayload | null = null;
  private localPlayerId = '';
  private currentScreen = 'loading';
  private authTab: 'login' | 'register' = 'login';
  private pauseOpen = false;
  private latestSnapshot: GameSnapshotPayload | null = null;
  private hitmarkerTimer = 0;
  private elimBannerTimer = 0;
  private vignetteTimer = 0;

  constructor() {
    const canvas = document.getElementById('three-canvas') as HTMLCanvasElement;
    this.engine = new FpsEngine(canvas, this.settings);
  }

  public async boot() {
    const bar = document.getElementById('loading-bar')!;
    const status = document.getElementById('loading-status')!;

    const setLoad = (pct: number, text: string) => {
      bar.style.width = `${pct}%`;
      status.textContent = text;
    };

    setLoad(15, 'Authenticating Operator Session...');
    this.profile = await ensureGuestOrSession();

    await this.engine.init((pct, msg) => setLoad(pct, msg));

    soundEngine.setVolumes(this.settings.sfxVolume, this.settings.musicVolume);
    window.addEventListener('pointerdown', () => soundEngine.unlock(), { once: true });
    soundEngine.startMenuMusic();

    this.connectSocket();
    this.wireEngineCallbacks();
    this.wireUiEvents();
    setupMobileControls(this.engine, () => this.togglePause());
    this.syncSettingsUi();
    this.renderProfileAndMenu();
    this.renderModes();
    this.renderMaps();
    this.renderWeapons();

    // Check URL ?room=CODE invite link
    const urlCode = new URLSearchParams(window.location.search).get('room');
    this.showScreen('menu');

    if (urlCode && urlCode.length >= 4) {
      socketClient.socket?.emit('joinRoomByCode', { code: urlCode }, (res: any) => {
        if (res?.ok) {
          this.currentRoom = res.room;
          this.localPlayerId = res.playerId;
          this.renderLobby();
          this.showScreen('lobby');
        } else {
          showToast(res?.error || 'Invite room unavailable');
        }
      });
    }
  }

  private connectSocket() {
    const sock = socketClient.connect();

    sock.on('connect', () => {
      if (this.currentRoom && this.currentRoom.status !== 'ended') {
        sock.emit('reconnectRoom', { roomId: this.currentRoom.roomId }, (res: any) => {
          if (res?.ok) {
            this.currentRoom = res.room;
            this.localPlayerId = res.playerId;
          }
        });
      }
    });

    sock.on('roomState', (room: RoomStatePayload) => {
      this.currentRoom = room;
      if (room.status === 'lobby') {
        this.renderLobby();
      } else if (room.status === 'countdown') {
        if (this.currentScreen !== 'hud') {
          this.enterMatchArena(room);
        }
        const cd = document.getElementById('hud-countdown')!;
        cd.textContent = String(room.countdownSec);
        cd.classList.remove('hidden');
      }
    });

    sock.on('matchStarted', (room: RoomStatePayload) => {
      this.currentRoom = room;
      document.getElementById('hud-countdown')!.classList.add('hidden');
      if (this.currentScreen !== 'hud') {
        this.enterMatchArena(room);
      }
      showToast('MATCH LIVE — ENGAGE!');
    });

    sock.on('gameSnapshot', (snap: GameSnapshotPayload) => {
      this.latestSnapshot = snap;
      this.engine.applySnapshot(snap);
      this.updateMatchHudFromSnapshot(snap);
    });

    sock.on('shotVisual', (visual) => {
      this.engine.spawnShotVisual(visual);
    });

    sock.on('ammoSync', (data: { weaponId: WeaponId; mag: number; reserve: number; reloadDone?: boolean }) => {
      this.engine.syncAmmo(data.weaponId, data.mag, data.reserve, data.reloadDone);
    });

    sock.on('hitConfirm', (hit: HitFeedbackPayload) => {
      soundEngine.playHitmarker(hit.headshot);
      const hm = document.getElementById('hud-hitmarker')!;
      hm.classList.remove('hidden');
      hm.classList.toggle('headshot', hit.headshot);
      clearTimeout(this.hitmarkerTimer);
      this.hitmarkerTimer = window.setTimeout(() => hm.classList.add('hidden'), 130);

      if (hit.eliminated) {
        soundEngine.playElimination();
      }
    });

    sock.on('tookDamage', () => {
      const vig = document.getElementById('hud-damage-vignette')!;
      vig.style.opacity = '1';
      clearTimeout(this.vignetteTimer);
      this.vignetteTimer = window.setTimeout(() => {
        vig.style.opacity = '0';
      }, 240);
    });

    sock.on('playerEliminated', (entry: KillFeedEntry) => {
      this.pushKillFeed(entry);
      if (entry.killerId === this.localPlayerId) {
        const banner = document.getElementById('hud-elim-banner')!;
        document.getElementById('hud-elim-text')!.textContent = entry.headshot
          ? `HEADSHOT ELIMINATION // ${entry.victimName}`
          : `ELIMINATED // ${entry.victimName}`;
        document.getElementById('hud-elim-pts')!.textContent = entry.headshot ? '+150 PTS' : '+100 PTS';
        banner.classList.remove('hidden');
        clearTimeout(this.elimBannerTimer);
        this.elimBannerTimer = window.setTimeout(() => banner.classList.add('hidden'), 1900);
      }
    });

    sock.on('playerRespawn', (data) => {
      this.engine.applyRespawn(data);
    });

    sock.on('lobbyChat', (msg: { sender: string; text: string }) => {
      const log = document.getElementById('lobby-chat-log')!;
      const line = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = `${msg.sender}: `;
      const span = document.createElement('span');
      span.textContent = msg.text;
      line.append(strong, span);
      log.appendChild(line);
      log.scrollTop = log.scrollHeight;
    });

    sock.on('matchResults', async (res: MatchResultPayload) => {
      this.engine.stopMatch();
      soundEngine.stopMapAmbience();
      soundEngine.startMenuMusic();
      this.renderMatchResults(res);
      this.showScreen('results');
      this.profile = await refreshProfile();
      this.renderProfileAndMenu();
    });

    sock.on('rematchStatus', (data: { votes: number; needed: number }) => {
      showToast(`Rematch votes: ${data.votes} / ${data.needed}`);
    });
  }

  private wireEngineCallbacks() {
    this.engine.setCallbacks({
      onHudUpdate: (h) => {
        document.getElementById('hud-health-val')!.textContent = String(h.health);
        document.getElementById('hud-shield-val')!.textContent = String(h.shield);
        document.getElementById('hud-health-bar')!.style.width = `${Math.max(0, h.health)}%`;
        document.getElementById('hud-shield-bar')!.style.width = `${Math.max(0, (h.shield / 50) * 100)}%`;

        document.getElementById('hud-ammo-mag')!.textContent = String(h.mag);
        document.getElementById('hud-ammo-res')!.textContent = String(h.reserve);
        document.getElementById('hud-weapon-name')!.textContent = WEAPONS[h.weaponId].name;
        document.getElementById('hud-reload-pill')!.classList.toggle('hidden', !h.reloading);

        document.getElementById('hud-slot-1')!.classList.toggle('active', h.weaponId === this.profile.equippedPrimary);
        document.getElementById('hud-slot-2')!.classList.toggle('active', h.weaponId === this.profile.equippedSecondary);

        const ch = document.getElementById('hud-crosshair')!;
        ch.style.setProperty('--spread', `${h.spreadPx}px`);
        ch.classList.toggle('hidden', h.sniperScoped);
        document.getElementById('hud-sniper-scope')!.classList.toggle('hidden', !h.sniperScoped);

        const resp = document.getElementById('hud-respawn-banner')!;
        resp.classList.toggle('hidden', h.alive);
        if (!h.alive) {
          document.getElementById('hud-respawn-sec')!.textContent = h.respawnSec.toFixed(1);
        }

        document.getElementById('hud-scoreboard')!.classList.toggle('hidden', !h.scoreboardOpen);
        document.getElementById('hud-ping')!.textContent = `${socketClient.currentPingMs} ms`;
      },
      onShoot: (payload) => {
        socketClient.socket?.emit('playerShoot', payload);
      },
      onReload: () => {
        socketClient.socket?.emit('playerReload');
      },
      onMoveSync: (state) => {
        socketClient.socket?.emit('playerMove', state);
      },
      onPauseToggle: () => this.togglePause(),
      onPointerLockChange: (locked) => {
        const useTouch = this.settings.forceTouch || isTouchDevice();
        const showPrompt = this.currentScreen === 'hud' && !this.pauseOpen && !locked && !useTouch;
        document.getElementById('hud-lock-prompt')!.classList.toggle('hidden', !showPrompt);
      }
    });
  }

  private enterMatchArena(room: RoomStatePayload) {
    soundEngine.stopMenuMusic();
    soundEngine.startMapAmbience();
    this.pauseOpen = false;
    this.engine.startMatch(room, this.localPlayerId);
    this.showScreen('hud');

    const useTouch = this.settings.forceTouch || isTouchDevice();
    document.getElementById('mobile-controls')!.classList.toggle('hidden', !useTouch);
    document.getElementById('hud-lock-prompt')!.classList.toggle('hidden', useTouch);
    document.getElementById('hud-player-name')!.textContent = this.profile.username;

    const isTdm = room.subMode === 'tdm';
    document.getElementById('hud-alpha-label')!.textContent = isTdm ? 'ALPHA' : 'LEADER';
    document.getElementById('hud-omega-label')!.textContent = isTdm ? 'OMEGA' : 'TARGET';
    document.getElementById('hud-mode-tag')!.textContent = `${(room.subMode || room.mode).toUpperCase()} · ${room.scoreLimit}`;
    document.getElementById('hud-killfeed')!.innerHTML = '';

    if (!useTouch) {
      this.engine.requestPointerLock();
    }
  }

  private updateMatchHudFromSnapshot(snap: GameSnapshotPayload) {
    document.getElementById('hud-timer')!.textContent = formatTime(snap.timeRemainingSec);
    const isTdm = this.currentRoom?.subMode === 'tdm';
    if (isTdm) {
      document.getElementById('hud-alpha-score')!.textContent = String(snap.teamScores.alpha);
      document.getElementById('hud-omega-score')!.textContent = String(snap.teamScores.omega);
    } else {
      const top = [...snap.players].sort((a, b) => b.kills - a.kills)[0];
      document.getElementById('hud-alpha-score')!.textContent = String(top?.kills || 0);
      document.getElementById('hud-omega-score')!.textContent = String(this.currentRoom?.scoreLimit || 25);
    }

    const me = snap.players.find((p) => p.id === this.localPlayerId);
    if (me) {
      document.getElementById('hud-elim-count')!.textContent = `${me.kills} ELIMS`;
    }

    // Update Minimap
    const mm = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    if (this.currentRoom) {
      drawMinimap(
        mm,
        this.currentRoom.mapId,
        this.engine.getLocalPlayerPosition(),
        this.localPlayerId,
        me?.team || 'ffa',
        snap.players
      );
    }

    // Update Tab Scoreboard
    const tbody = document.getElementById('hud-scoreboard-body')!;
    tbody.innerHTML = '';
    const sorted = [...snap.players].sort((a, b) => b.score - a.score || b.kills - a.kills);
    for (const p of sorted) {
      const tr = document.createElement('tr');
      const cells = [
        p.username,
        p.team.toUpperCase(),
        String(p.kills),
        String(p.deaths),
        String(p.assists),
        String(p.score),
        p.isBot ? 'BOT' : `${p.ping}ms`
      ];
      cells.forEach((val) => {
        const td = document.createElement('td');
        td.textContent = val;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
  }

  private pushKillFeed(entry: KillFeedEntry) {
    const feed = document.getElementById('hud-killfeed')!;
    const item = document.createElement('div');
    item.className = 'killfeed-item';
    item.textContent = `${entry.killerName} [${WEAPONS[entry.weaponId].category}]${entry.headshot ? ' 🎯' : ''} ${entry.victimName}`;
    feed.prepend(item);
    while (feed.children.length > 5) feed.lastElementChild?.remove();
    setTimeout(() => item.remove(), 5500);
  }

  private showScreen(name: string) {
    this.currentScreen = name;
    document.querySelectorAll<HTMLElement>('.screen').forEach((s) => s.classList.remove('active'));
    document.getElementById(`screen-${name}`)?.classList.add('active');

    const topbar = document.getElementById('menu-topbar')!;
    const hideTopbar = name === 'loading' || name === 'hud' || name === 'pause' || name === 'results';
    topbar.classList.toggle('hidden', hideTopbar);

    document.querySelectorAll<HTMLElement>('.nav-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.screen === name);
    });

    if (name === 'leaderboard') void this.loadLeaderboard('global');
    if (name === 'profile') this.renderProfileScreen();
    if (name === 'weapons') this.renderWeapons();
  }

  private togglePause() {
    if (this.currentScreen !== 'hud' && this.currentScreen !== 'pause') return;
    this.pauseOpen = !this.pauseOpen;
    this.engine.setPaused(this.pauseOpen);
    document.getElementById('screen-pause')!.classList.toggle('active', this.pauseOpen);
    if (!this.pauseOpen && !(this.settings.forceTouch || isTouchDevice())) {
      this.engine.requestPointerLock();
    }
  }

  private wireUiEvents() {
    // Topbar & navigation
    document.getElementById('nav-home-btn')!.addEventListener('click', () => this.showScreen('menu'));
    document.querySelectorAll<HTMLElement>('.nav-pill').forEach((el) => {
      el.addEventListener('click', () => {
        if (el.dataset.screen) this.showScreen(el.dataset.screen);
      });
    });
    document.querySelectorAll<HTMLElement>('.btn-back').forEach((el) => {
      el.addEventListener('click', () => this.showScreen(el.dataset.back || 'menu'));
    });

    document.getElementById('music-toggle-btn')!.addEventListener('click', (e) => {
      const on = soundEngine.toggleMusic();
      (e.currentTarget as HTMLElement).textContent = on ? '🔊 MUSIC' : '🔇 MUTED';
    });

    const toggleFullscreen = () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.();
      } else {
        void document.exitFullscreen?.();
      }
    };
    document.getElementById('fullscreen-btn')!.addEventListener('click', toggleFullscreen);
    document.getElementById('btn-pause-fullscreen')!.addEventListener('click', toggleFullscreen);

    // Main menu actions
    document.getElementById('btn-open-modes')!.addEventListener('click', () => this.showScreen('modes'));
    document.getElementById('btn-open-maps')!.addEventListener('click', () => this.showScreen('maps'));
    document.getElementById('btn-open-private')!.addEventListener('click', () => this.showScreen('private'));
    document.getElementById('btn-goto-armory')!.addEventListener('click', () => this.showScreen('weapons'));
    document.getElementById('topbar-user-btn')!.addEventListener('click', () => this.showScreen('profile'));

    document.getElementById('btn-play-now')!.addEventListener('click', () => {
      if (this.selectedMode === 'private') {
        this.showScreen('private');
        return;
      }
      if (this.selectedMode === 'practice') {
        this.launchPractice();
        return;
      }
      this.startPublicMatchmaking();
    });

    document.getElementById('btn-quick-practice')!.addEventListener('click', () => this.launchPractice());
    document.getElementById('btn-cancel-mm')!.addEventListener('click', () => {
      socketClient.socket?.emit('leaveRoom');
      this.showScreen('menu');
    });

    // Auth Modal
    const authDialog = document.getElementById('auth-dialog') as HTMLDialogElement;
    const openAuth = () => authDialog.showModal();
    document.getElementById('btn-open-auth')!.addEventListener('click', openAuth);
    document.getElementById('btn-profile-auth')!.addEventListener('click', openAuth);
    document.getElementById('auth-close-btn')!.addEventListener('click', () => authDialog.close());

    document.querySelectorAll<HTMLElement>('[data-auth-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.authTab = tab.dataset.authTab === 'register' ? 'register' : 'login';
        document.querySelectorAll('[data-auth-tab]').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById('auth-submit-btn')!.textContent =
          this.authTab === 'login' ? 'SIGN IN' : 'CREATE ACCOUNT';
        const passInput = document.getElementById('auth-password') as HTMLInputElement;
        passInput.autocomplete = this.authTab === 'login' ? 'current-password' : 'new-password';
      });
    });

    document.getElementById('auth-form')!.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('auth-error')!;
      errEl.textContent = '';
      const u = (document.getElementById('auth-username') as HTMLInputElement).value;
      const p = (document.getElementById('auth-password') as HTMLInputElement).value;
      try {
        this.profile =
          this.authTab === 'login' ? await loginAccount(u, p) : await registerAccount(u, p);
        this.connectSocket();
        this.renderProfileAndMenu();
        this.renderProfileScreen();
        authDialog.close();
        showToast(`Welcome, ${this.profile.username}!`);
      } catch (err) {
        errEl.textContent = (err as Error).message;
      }
    });

    document.getElementById('auth-guest-btn')!.addEventListener('click', async () => {
      this.profile = await createNewGuest();
      this.connectSocket();
      this.renderProfileAndMenu();
      authDialog.close();
      showToast(`Signed in as Guest ${this.profile.username}`);
    });

    // Private Room
    document.getElementById('btn-create-private')!.addEventListener('click', () => {
      const subMode = (document.getElementById('private-submode') as HTMLSelectElement).value as 'tdm' | 'ffa' | 'duel';
      const mapId = (document.getElementById('private-map') as HTMLSelectElement).value as MapId;
      socketClient.socket?.emit('createPrivateRoom', { subMode, mapId }, (res: any) => {
        if (res?.ok) {
          this.currentRoom = res.room;
          this.localPlayerId = res.playerId;
          this.renderLobby();
          this.showScreen('lobby');
        } else {
          showToast(res?.error || 'Could not create private room');
        }
      });
    });

    document.getElementById('btn-join-private')!.addEventListener('click', () => {
      const code = (document.getElementById('private-code-input') as HTMLInputElement).value.trim().toUpperCase();
      const errEl = document.getElementById('private-error')!;
      errEl.textContent = '';
      socketClient.socket?.emit('joinRoomByCode', { code }, (res: any) => {
        if (res?.ok) {
          this.currentRoom = res.room;
          this.localPlayerId = res.playerId;
          this.renderLobby();
          this.showScreen('lobby');
        } else {
          errEl.textContent = res?.error || 'Room not found';
        }
      });
    });

    // Lobby controls
    document.getElementById('btn-copy-code')!.addEventListener('click', () => {
      if (!this.currentRoom) return;
      const url = `${window.location.origin}?room=${this.currentRoom.code}`;
      void navigator.clipboard?.writeText(url);
      showToast(`Copied invite link (Code: ${this.currentRoom.code})`);
    });
    document.getElementById('btn-switch-team')!.addEventListener('click', () => {
      socketClient.socket?.emit('switchTeam');
    });
    document.getElementById('btn-toggle-ready')!.addEventListener('click', () => {
      socketClient.socket?.emit('toggleReady');
    });
    document.getElementById('btn-lobby-start')!.addEventListener('click', () => {
      socketClient.socket?.emit('startMatch');
    });
    document.getElementById('btn-lobby-leave')!.addEventListener('click', () => {
      socketClient.socket?.emit('leaveRoom');
      this.currentRoom = null;
      this.showScreen('menu');
    });
    document.getElementById('lobby-map-select')!.addEventListener('change', (e) => {
      socketClient.socket?.emit('lobbyUpdateConfig', { mapId: (e.target as HTMLSelectElement).value });
    });
    document.getElementById('lobby-mode-select')!.addEventListener('change', (e) => {
      socketClient.socket?.emit('lobbyUpdateConfig', { subMode: (e.target as HTMLSelectElement).value });
    });
    document.getElementById('lobby-chat-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('lobby-chat-input') as HTMLInputElement;
      if (input.value.trim()) {
        socketClient.socket?.emit('lobbyChat', input.value.trim());
        input.value = '';
      }
    });

    // HUD & Pause buttons
    document.getElementById('hud-lock-prompt')!.addEventListener('click', () => this.engine.requestPointerLock());
    document.getElementById('hud-slot-1')!.addEventListener('click', () => this.engine.switchWeapon(1));
    document.getElementById('hud-slot-2')!.addEventListener('click', () => this.engine.switchWeapon(2));

    document.getElementById('btn-pause-resume')!.addEventListener('click', () => this.togglePause());
    document.getElementById('btn-pause-settings')!.addEventListener('click', () => {
      this.pauseOpen = false;
      document.getElementById('screen-pause')!.classList.remove('active');
      this.engine.stopMatch();
      socketClient.socket?.emit('leaveRoom');
      soundEngine.stopMapAmbience();
      soundEngine.startMenuMusic();
      this.showScreen('settings');
    });
    document.getElementById('btn-pause-leave')!.addEventListener('click', () => {
      this.pauseOpen = false;
      document.getElementById('screen-pause')!.classList.remove('active');
      this.engine.stopMatch();
      socketClient.socket?.emit('leaveRoom');
      this.currentRoom = null;
      soundEngine.stopMapAmbience();
      soundEngine.startMenuMusic();
      this.showScreen('menu');
    });

    // Match Results
    document.getElementById('btn-rematch')!.addEventListener('click', () => {
      socketClient.socket?.emit('requestRematch');
      showToast('Rematch requested...');
    });
    document.getElementById('btn-results-menu')!.addEventListener('click', () => {
      socketClient.socket?.emit('leaveRoom');
      this.currentRoom = null;
      this.showScreen('menu');
    });

    // Leaderboard tabs
    document.querySelectorAll<HTMLElement>('[data-lb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-lb]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        void this.loadLeaderboard(btn.dataset.lb === 'weekly' ? 'weekly' : 'global');
      });
    });

    // Settings controls
    this.wireSettingsListeners();
  }

  private startPublicMatchmaking() {
    this.showScreen('matchmaking');
    document.getElementById('mm-title')!.textContent = `MATCHMAKING // ${this.selectedMode.toUpperCase()}`;
    document.getElementById('mm-subtitle')!.textContent = `Arena: ${MAPS[this.selectedMap].name}`;

    socketClient.socket?.emit(
      'joinMatchmaking',
      { mode: this.selectedMode, mapId: this.selectedMap },
      (res: any) => {
        if (res?.ok) {
          this.currentRoom = res.room;
          this.localPlayerId = res.playerId;
          if (res.room.status === 'playing') {
            this.enterMatchArena(res.room);
          } else {
            this.renderLobby();
            this.showScreen('lobby');
          }
        } else {
          showToast(res?.error || 'Matchmaking failed');
          this.showScreen('menu');
        }
      }
    );
  }

  private launchPractice() {
    socketClient.socket?.emit(
      'startPractice',
      { mapId: this.selectedMap, subMode: this.selectedMode === 'tdm' ? 'tdm' : 'ffa', botCount: 5 },
      (res: any) => {
        if (res?.ok) {
          this.currentRoom = res.room;
          this.localPlayerId = res.playerId;
          this.enterMatchArena(res.room);
        } else {
          showToast(res?.error || 'Could not start practice');
        }
      }
    );
  }

  private renderProfileAndMenu() {
    const p = this.profile;
    document.getElementById('topbar-avatar')!.textContent = p.avatar;
    document.getElementById('topbar-username')!.textContent = p.username;
    document.getElementById('topbar-level')!.textContent = `LVL ${p.level} · ${p.credits} CR`;

    document.getElementById('mini-kills')!.textContent = String(p.kills);
    document.getElementById('mini-kd')!.textContent = (p.kills / Math.max(1, p.deaths)).toFixed(2);
    const wr = p.matchesPlayed > 0 ? Math.round((p.wins / p.matchesPlayed) * 100) : 0;
    document.getElementById('mini-wr')!.textContent = `${wr}%`;
    document.getElementById('mini-best')!.textContent = String(p.highestScore);

    document.getElementById('menu-loadout-label')!.textContent =
      `${WEAPONS[p.equippedPrimary].name} + ${WEAPONS[p.equippedSecondary].name}`;

    const modeNames: Record<GameMode, string> = {
      tdm: 'TEAM DEATHMATCH',
      ffa: 'FREE FOR ALL',
      duel: '1v1 DUEL',
      private: 'PRIVATE MATCH',
      practice: 'PRACTICE VS BOTS'
    };
    document.getElementById('menu-selected-mode')!.textContent = modeNames[this.selectedMode];
    document.getElementById('menu-selected-map')!.textContent = MAPS[this.selectedMap].name;

    const list = document.getElementById('menu-missions-list')!;
    list.innerHTML = '';
    for (const m of p.missions) {
      const li = document.createElement('li');
      li.className = 'mission-item';
      const top = document.createElement('div');
      top.className = 'mission-top';
      const t = document.createElement('span');
      t.textContent = m.completed ? `✅ ${m.title}` : m.title;
      const prog = document.createElement('span');
      prog.textContent = `${m.progress}/${m.target} · +${m.rewardXp} XP`;
      top.append(t, prog);

      const bar = document.createElement('div');
      bar.className = 'mission-bar';
      const fill = document.createElement('div');
      fill.className = 'mission-bar-fill';
      fill.style.width = `${Math.min(100, (m.progress / m.target) * 100)}%`;
      bar.appendChild(fill);
      li.append(top, bar);
      list.appendChild(li);
    }
  }

  private renderModes() {
    const modes: { id: GameMode; name: string; desc: string; players: string }[] = [
      { id: 'tdm', name: 'TEAM DEATHMATCH', desc: 'Two squads clash. First team to 50 eliminations wins.', players: 'Up to 8 Players (4v4)' },
      { id: 'ffa', name: 'FREE FOR ALL', desc: 'Every operator for themselves. Highest elimination score wins.', players: 'Up to 8 Players' },
      { id: 'duel', name: '1v1 BATTLE', desc: 'Pure head-to-head tactical duel. First to 15 eliminations.', players: '2 Players' },
      { id: 'private', name: 'PRIVATE MATCH', desc: 'Create a custom lobby with a room code and invite friends.', players: 'Custom 2-8 Players' },
      { id: 'practice', name: 'PRACTICE VS BOTS', desc: 'Hone your aim and test weapons against tactical AI bots.', players: 'Solo + 5 AI Bots' }
    ];

    const grid = document.getElementById('modes-grid')!;
    grid.innerHTML = '';
    for (const m of modes) {
      const card = document.createElement('div');
      card.className = `choice-card ${this.selectedMode === m.id ? 'selected' : ''}`;
      card.innerHTML = `<span class="badge-amber">${m.players}</span><h3></h3><p></p>`;
      card.querySelector('h3')!.textContent = m.name;
      card.querySelector('p')!.textContent = m.desc;
      card.addEventListener('click', () => {
        this.selectedMode = m.id;
        this.renderProfileAndMenu();
        this.renderModes();
        this.showScreen(m.id === 'private' ? 'private' : 'menu');
      });
      grid.appendChild(card);
    }
  }

  private renderMaps() {
    const grid = document.getElementById('maps-grid')!;
    grid.innerHTML = '';
    for (const map of MAP_LIST) {
      const card = document.createElement('div');
      card.className = `choice-card ${this.selectedMap === map.id ? 'selected' : ''}`;
      const badge = document.createElement('span');
      badge.className = 'badge-amber';
      badge.textContent = map.subtitle;
      const h3 = document.createElement('h3');
      h3.textContent = map.name;
      const p = document.createElement('p');
      p.textContent = map.description;
      card.append(badge, h3, p);

      card.addEventListener('click', () => {
        this.selectedMap = map.id;
        this.engine.previewMap(map.id);
        this.renderProfileAndMenu();
        this.renderMaps();
        showToast(`Previewing ${map.name}`);
      });
      grid.appendChild(card);
    }
  }

  private renderWeapons() {
    const grid = document.getElementById('weapons-grid')!;
    grid.innerHTML = '';

    for (const w of WEAPON_LIST) {
      const isPrimary = this.profile.equippedPrimary === w.id;
      const isSecondary = this.profile.equippedSecondary === w.id;
      const card = document.createElement('div');
      card.className = `choice-card ${isPrimary || isSecondary ? 'selected' : ''}`;

      const badge = document.createElement('span');
      badge.className = 'badge-amber';
      badge.textContent = `${w.category.toUpperCase()} · MAG ${w.magSize}`;

      const h3 = document.createElement('h3');
      h3.textContent = w.name;
      const p = document.createElement('p');
      p.textContent = w.description;

      const dmgPct = Math.min(100, w.id === 'shotgun' ? 95 : (w.damage / 90) * 100);
      const rofPct = Math.min(100, (120 / Math.max(60, w.fireRateMs)) * 60);

      const mkBar = (label: string, pct: number) => {
        const row = document.createElement('div');
        row.className = 'stat-bar-row';
        row.innerHTML = `<span>${label}</span><div class="stat-bar-track"><div class="stat-bar-fill" style="width:${pct}%"></div></div>`;
        return row;
      };

      const btnRow = document.createElement('div');
      btnRow.style.display = 'flex';
      btnRow.style.gap = '0.5rem';
      btnRow.style.marginTop = '0.5rem';

      const b1 = document.createElement('button');
      b1.type = 'button';
      b1.className = isPrimary ? 'btn-primary' : 'btn-sm';
      b1.textContent = isPrimary ? 'PRIMARY ✓' : 'EQUIP PRIMARY';
      b1.addEventListener('click', async () => {
        this.profile = await saveLoadout({ equippedPrimary: w.id });
        this.renderProfileAndMenu();
        this.renderWeapons();
      });

      const b2 = document.createElement('button');
      b2.type = 'button';
      b2.className = isSecondary ? 'btn-primary' : 'btn-sm';
      b2.textContent = isSecondary ? 'SIDEARM ✓' : 'EQUIP SIDEARM';
      b2.addEventListener('click', async () => {
        this.profile = await saveLoadout({ equippedSecondary: w.id });
        this.renderProfileAndMenu();
        this.renderWeapons();
      });

      btnRow.append(b1, b2);
      card.append(badge, h3, p, mkBar('DAMAGE', dmgPct), mkBar('FIRE RATE', rofPct), btnRow);
      grid.appendChild(card);
    }

    // Weapon skins
    const skinsGrid = document.getElementById('weapon-skins-grid')!;
    skinsGrid.innerHTML = '';
    for (const skin of SKINS.filter((s) => s.type === 'weapon')) {
      const unlocked = this.profile.unlockedSkins.includes(skin.id);
      const equipped = this.profile.equippedWeaponSkin === skin.id;
      const card = document.createElement('div');
      card.className = 'skin-card';

      const sw = document.createElement('div');
      sw.className = 'skin-swatch';
      sw.style.background = `linear-gradient(120deg, ${skin.primaryColor} 45%, ${skin.secondaryColor} 100%)`;

      const title = document.createElement('strong');
      title.textContent = skin.name;
      const sub = document.createElement('small');
      sub.style.color = '#94a3b8';
      sub.textContent = unlocked ? skin.rarity.toUpperCase() : `LVL ${skin.unlockLevel} · ${skin.costCredits} CR`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = equipped ? 'btn-primary' : 'btn-sm';
      btn.textContent = equipped ? 'EQUIPPED ✓' : unlocked ? 'EQUIP' : `UNLOCK (${skin.costCredits} CR)`;
      btn.addEventListener('click', async () => {
        try {
          this.profile = unlocked
            ? await saveLoadout({ equippedWeaponSkin: skin.id })
            : await unlockSkinApi(skin.id);
          this.renderProfileAndMenu();
          this.renderWeapons();
        } catch (err) {
          showToast((err as Error).message);
        }
      });

      card.append(sw, title, sub, btn);
      skinsGrid.appendChild(card);
    }
  }

  private renderProfileScreen() {
    const p = this.profile;
    document.getElementById('profile-account-badge')!.textContent = p.isGuest
      ? 'Guest Account — Upgrade to preserve global rank permanently.'
      : `Verified Operator: ${p.username}`;

    const root = document.getElementById('profile-content')!;
    root.innerHTML = '';

    // Overview Card
    const overview = document.createElement('div');
    overview.className = 'glass-panel pad-lg';
    const kd = (p.kills / Math.max(1, p.deaths)).toFixed(2);
    const wr = p.matchesPlayed > 0 ? Math.round((p.wins / p.matchesPlayed) * 100) : 0;

    overview.innerHTML = `
      <h3>${p.avatar} ${p.username}</h3>
      <p style="color:#fbbf24;margin:0.35rem 0;">Level ${p.level} · ${p.xp} / ${p.xpToNext} XP · ${p.credits} Credits</p>
      <div class="mini-stat-grid" style="margin-top:0.9rem;">
        <div><span>ELIMINATIONS</span><strong>${p.kills}</strong></div>
        <div><span>DEATHS</span><strong>${p.deaths}</strong></div>
        <div><span>K/D RATIO</span><strong>${kd}</strong></div>
        <div><span>HEADSHOTS</span><strong>${p.headshots}</strong></div>
        <div><span>WINS / MATCHES</span><strong>${p.wins}/${p.matchesPlayed} (${wr}%)</strong></div>
        <div><span>HIGHEST SCORE</span><strong>${p.highestScore}</strong></div>
      </div>
    `;

    // Avatar & Operator Skins Card
    const customCard = document.createElement('div');
    customCard.className = 'glass-panel pad-lg';
    const avTitle = document.createElement('h3');
    avTitle.textContent = 'AVATAR & OPERATOR SKINS';
    const avRow = document.createElement('div');
    avRow.style.display = 'flex';
    avRow.style.flexWrap = 'wrap';
    avRow.style.gap = '0.45rem';
    avRow.style.margin = '0.65rem 0 1rem';
    for (const av of AVATARS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = av === p.avatar ? 'btn-primary' : 'btn-sm';
      b.textContent = av;
      b.addEventListener('click', async () => {
        this.profile = await saveLoadout({ avatar: av });
        this.renderProfileAndMenu();
        this.renderProfileScreen();
      });
      avRow.appendChild(b);
    }

    const opList = document.createElement('div');
    opList.className = 'skins-grid';
    for (const skin of SKINS.filter((s) => s.type === 'operator')) {
      const unlocked = p.unlockedSkins.includes(skin.id);
      const equipped = p.equippedOperatorSkin === skin.id;
      const sc = document.createElement('div');
      sc.className = 'skin-card';
      const sw = document.createElement('div');
      sw.className = 'skin-swatch';
      sw.style.background = `linear-gradient(120deg, ${skin.primaryColor}, ${skin.secondaryColor})`;
      const nm = document.createElement('strong');
      nm.textContent = skin.name;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = equipped ? 'btn-primary' : 'btn-sm';
      btn.textContent = equipped ? 'EQUIPPED' : unlocked ? 'EQUIP' : `UNLOCK (${skin.costCredits} CR)`;
      btn.addEventListener('click', async () => {
        try {
          this.profile = unlocked
            ? await saveLoadout({ equippedOperatorSkin: skin.id })
            : await unlockSkinApi(skin.id);
          this.renderProfileAndMenu();
          this.renderProfileScreen();
        } catch (err) {
          showToast((err as Error).message);
        }
      });
      sc.append(sw, nm, btn);
      opList.appendChild(sc);
    }
    customCard.append(avTitle, avRow, opList);

    // Achievements Card
    const achCard = document.createElement('div');
    achCard.className = 'glass-panel pad-lg';
    const achHead = document.createElement('h3');
    achHead.textContent = 'ACHIEVEMENTS';
    achCard.appendChild(achHead);
    const achList = document.createElement('ul');
    achList.className = 'missions-list';
    achList.style.marginTop = '0.7rem';
    for (const a of ACHIEVEMENTS) {
      const done = p.unlockedAchievements.includes(a.id);
      const li = document.createElement('li');
      li.className = 'mission-item';
      li.style.opacity = done ? '1' : '0.55';
      const title = document.createElement('strong');
      title.textContent = `${a.icon} ${a.title} ${done ? '✓' : ''}`;
      const desc = document.createElement('div');
      desc.style.fontSize = '0.78rem';
      desc.style.color = '#94a3b8';
      desc.textContent = `${a.description} (+${a.rewardXp} XP / +${a.rewardCredits} CR)`;
      li.append(title, desc);
      achList.appendChild(li);
    }
    achCard.appendChild(achList);

    root.append(overview, customCard, achCard);
  }

  private renderLobby() {
    const r = this.currentRoom;
    if (!r) return;
    document.getElementById('lobby-code')!.textContent = r.code;
    document.getElementById('lobby-meta')!.textContent =
      `${(r.subMode || r.mode).toUpperCase()} · ${MAPS[r.mapId].name} · ${r.players.length}/${r.maxPlayers} Operators`;

    const me = r.players.find((p) => p.id === this.localPlayerId);
    const isHost = Boolean(me?.isHost);
    (document.getElementById('lobby-map-select') as HTMLSelectElement).value = r.mapId;
    (document.getElementById('lobby-mode-select') as HTMLSelectElement).value = r.subMode || 'tdm';
    document.getElementById('host-controls')!.classList.toggle('hidden', !isHost);
    document.getElementById('btn-switch-team')!.classList.toggle('hidden', r.subMode !== 'tdm');
    document.getElementById('btn-lobby-start')!.classList.toggle('hidden', r.isPrivate && !isHost);

    const list = document.getElementById('lobby-players-list')!;
    list.innerHTML = '';
    for (const p of r.players) {
      const li = document.createElement('li');
      li.className = `roster-item team-${p.team}`;
      const left = document.createElement('span');
      left.textContent = `${p.avatar} ${p.username} (LVL ${p.level}) ${p.isHost ? '👑' : ''}`;
      const right = document.createElement('span');
      right.textContent = `${p.team.toUpperCase()} · ${p.ready ? 'READY ✓' : 'WAITING'}`;
      li.append(left, right);
      list.appendChild(li);
    }
  }

  private renderMatchResults(res: MatchResultPayload) {
    const me = res.scoreboard.find((s) => s.id === this.localPlayerId);
    const won =
      res.winnerTeam === 'draw'
        ? false
        : this.currentRoom?.subMode === 'tdm'
          ? me?.team === res.winnerTeam
          : res.scoreboard[0]?.id === this.localPlayerId;

    document.getElementById('results-subtitle')!.textContent = `${MAPS[res.mapId].name} · ${res.mode.toUpperCase()}`;
    document.getElementById('results-winner')!.textContent =
      res.winnerTeam === 'draw' ? 'MATCH DRAW' : won ? 'VICTORY' : `WINNER: ${res.winnerName}`;

    const rewardsBox = document.getElementById('results-rewards')!;
    rewardsBox.innerHTML = '';
    const rw = res.rewardsByUserId[this.profile.id];
    if (rw) {
      const addChip = (txt: string) => {
        const c = document.createElement('div');
        c.className = 'reward-chip';
        c.textContent = txt;
        rewardsBox.appendChild(c);
      };
      addChip(`+${rw.xpEarned} XP`);
      addChip(`+${rw.creditsEarned} CREDITS`);
      if (rw.leveledUp) addChip(`🎉 LEVEL UP! LVL ${rw.newLevel}`);
      for (const a of rw.newAchievements) {
        const def = ACHIEVEMENTS.find((x) => x.id === a);
        if (def) addChip(`${def.icon} ${def.title}`);
      }
    }

    const tbody = document.getElementById('results-tbody')!;
    tbody.innerHTML = '';
    for (const row of res.scoreboard) {
      const tr = document.createElement('tr');
      [row.username, row.team.toUpperCase(), String(row.kills), String(row.deaths), String(row.assists), String(row.score)].forEach(
        (val) => {
          const td = document.createElement('td');
          td.textContent = val;
          tr.appendChild(td);
        }
      );
      tbody.appendChild(tr);
    }
  }

  private async loadLeaderboard(period: 'global' | 'weekly') {
    const tbody = document.getElementById('leaderboard-tbody')!;
    tbody.innerHTML = '<tr><td colspan="7">Loading rankings...</td></tr>';
    try {
      const entries = await fetchLeaderboard(period);
      tbody.innerHTML = '';
      if (entries.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7">No ranked matches recorded yet.</td></tr>';
        return;
      }
      for (const e of entries) {
        const tr = document.createElement('tr');
        [`#${e.rank}`, `${e.avatar} ${e.username}`, String(e.level), String(e.kills), String(e.deaths), String(e.wins), String(e.score)].forEach(
          (val) => {
            const td = document.createElement('td');
            td.textContent = val;
            tr.appendChild(td);
          }
        );
        tbody.appendChild(tr);
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7">${(err as Error).message}</td></tr>`;
    }
  }

  private syncSettingsUi() {
    (document.getElementById('set-sens') as HTMLInputElement).value = String(this.settings.sensitivity);
    document.getElementById('val-sens')!.textContent = this.settings.sensitivity.toFixed(2);
    (document.getElementById('set-fov') as HTMLInputElement).value = String(this.settings.fov);
    document.getElementById('val-fov')!.textContent = String(this.settings.fov);
    (document.getElementById('set-sfx') as HTMLInputElement).value = String(this.settings.sfxVolume);
    document.getElementById('val-sfx')!.textContent = `${this.settings.sfxVolume}%`;
    (document.getElementById('set-music') as HTMLInputElement).value = String(this.settings.musicVolume);
    document.getElementById('val-music')!.textContent = `${this.settings.musicVolume}%`;
    (document.getElementById('set-quality') as HTMLSelectElement).value = this.settings.quality;
    (document.getElementById('set-touch') as HTMLInputElement).checked = this.settings.forceTouch;
    (document.getElementById('set-invert-y') as HTMLInputElement).checked = this.settings.invertY;
  }

  private wireSettingsListeners() {
    const save = () => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
      this.engine.applySettings(this.settings);
      soundEngine.setVolumes(this.settings.sfxVolume, this.settings.musicVolume);
      this.syncSettingsUi();
    };
    document.getElementById('set-sens')!.addEventListener('input', (e) => {
      this.settings.sensitivity = Number((e.target as HTMLInputElement).value);
      save();
    });
    document.getElementById('set-fov')!.addEventListener('input', (e) => {
      this.settings.fov = Number((e.target as HTMLInputElement).value);
      save();
    });
    document.getElementById('set-sfx')!.addEventListener('input', (e) => {
      this.settings.sfxVolume = Number((e.target as HTMLInputElement).value);
      save();
    });
    document.getElementById('set-music')!.addEventListener('input', (e) => {
      this.settings.musicVolume = Number((e.target as HTMLInputElement).value);
      save();
    });
    document.getElementById('set-quality')!.addEventListener('change', (e) => {
      this.settings.quality = (e.target as HTMLSelectElement).value as GameSettings['quality'];
      save();
    });
    document.getElementById('set-touch')!.addEventListener('change', (e) => {
      this.settings.forceTouch = (e.target as HTMLInputElement).checked;
      save();
    });
    document.getElementById('set-invert-y')!.addEventListener('change', (e) => {
      this.settings.invertY = (e.target as HTMLInputElement).checked;
      save();
    });
  }
}

const app = new StrikezoneApp();
app.boot().catch((err) => {
  console.error('STRIKEZONE boot failed:', err);
  document.getElementById('loading-status')!.textContent = `Boot Error: ${(err as Error).message}`;
});
