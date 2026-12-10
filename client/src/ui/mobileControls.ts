import type { FpsEngine } from '../game/fpsEngine';

export function setupMobileControls(engine: FpsEngine, onPause: () => void) {
  const joyZone = document.getElementById('mob-joystick-zone')!;
  const joyKnob = document.getElementById('mob-joystick-knob')!;
  const lookZone = document.getElementById('mob-look-zone')!;
  const shootBtn = document.getElementById('mob-shoot-btn')!;
  const adsBtn = document.getElementById('mob-ads-btn')!;
  const jumpBtn = document.getElementById('mob-jump-btn')!;
  const crouchBtn = document.getElementById('mob-crouch-btn')!;
  const reloadBtn = document.getElementById('mob-reload-btn')!;
  const swapBtn = document.getElementById('mob-swap-btn')!;
  const pauseBtn = document.getElementById('mob-pause-btn')!;

  let joyTouchId: number | null = null;
  let joyOrigin = { x: 0, y: 0 };
  const maxRadius = 44;

  joyZone.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      if (!t || joyTouchId !== null) return;
      joyTouchId = t.identifier;
      const rect = joyZone.querySelector('.joystick-base')!.getBoundingClientRect();
      joyOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    { passive: false }
  );

  joyZone.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== joyTouchId) continue;
        const dx = t.clientX - joyOrigin.x;
        const dy = t.clientY - joyOrigin.y;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(dist, maxRadius);
        const angle = Math.atan2(dy, dx);
        const kx = Math.cos(angle) * clamped;
        const ky = Math.sin(angle) * clamped;
        joyKnob.style.transform = `translate(${kx}px, ${ky}px)`;
        const nx = kx / maxRadius;
        const ny = -ky / maxRadius;
        engine.setTouchMove(nx, ny, dist > maxRadius * 0.82 && ny > 0.3);
      }
    },
    { passive: false }
  );

  const resetJoy = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === joyTouchId) {
        joyTouchId = null;
        joyKnob.style.transform = 'translate(0px, 0px)';
        engine.setTouchMove(0, 0, false);
      }
    }
  };
  joyZone.addEventListener('touchend', resetJoy);
  joyZone.addEventListener('touchcancel', resetJoy);

  // Right-side touch look
  let lookTouchId: number | null = null;
  let lastLook = { x: 0, y: 0 };

  lookZone.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      if (!t || lookTouchId !== null) return;
      lookTouchId = t.identifier;
      lastLook = { x: t.clientX, y: t.clientY };
    },
    { passive: false }
  );

  lookZone.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== lookTouchId) continue;
        engine.addTouchLook(t.clientX - lastLook.x, t.clientY - lastLook.y);
        lastLook = { x: t.clientX, y: t.clientY };
      }
    },
    { passive: false }
  );

  const endLook = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === lookTouchId) lookTouchId = null;
    }
  };
  lookZone.addEventListener('touchend', endLook);
  lookZone.addEventListener('touchcancel', endLook);

  // Shoot button also supports drag-to-aim while firing
  let fireTouchId: number | null = null;
  let lastFirePos = { x: 0, y: 0 };
  shootBtn.addEventListener(
    'touchstart',
    (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      if (!t) return;
      fireTouchId = t.identifier;
      lastFirePos = { x: t.clientX, y: t.clientY };
      engine.setTouchFire(true);
    },
    { passive: false }
  );
  shootBtn.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier !== fireTouchId) continue;
        engine.addTouchLook(t.clientX - lastFirePos.x, t.clientY - lastFirePos.y);
        lastFirePos = { x: t.clientX, y: t.clientY };
      }
    },
    { passive: false }
  );
  const stopFire = () => {
    fireTouchId = null;
    engine.setTouchFire(false);
  };
  shootBtn.addEventListener('touchend', stopFire);
  shootBtn.addEventListener('touchcancel', stopFire);

  // Also allow mouse click testing when Force Touch is enabled on desktop
  shootBtn.addEventListener('mousedown', () => engine.setTouchFire(true));
  window.addEventListener('mouseup', () => engine.setTouchFire(false));

  adsBtn.addEventListener('click', () => engine.toggleTouchAds());
  jumpBtn.addEventListener('click', () => engine.triggerTouchJump());
  crouchBtn.addEventListener('click', () => engine.toggleCrouch());
  reloadBtn.addEventListener('click', () => engine.triggerReload());
  swapBtn.addEventListener('click', () => engine.switchWeapon('toggle'));
  pauseBtn.addEventListener('click', onPause);
}
