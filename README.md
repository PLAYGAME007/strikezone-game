# STRIKEZONE – 3D Real-Time Multiplayer FPS

STRIKEZONE is a full-stack, true 3D first-person multiplayer shooter built with **Three.js**, **Rapier3D (`@dimforge/rapier3d-compat`)**, **TypeScript**, **Vite**, **Node.js / Express**, **Socket.IO**, and **PostgreSQL**.

## Features

- **True 3D First-Person Gameplay:** Pointer-Lock mouse aiming, WASD movement, Space jump, Shift sprint, C crouch, Left-Click shoot, Right-Click ADS (including Sniper Scope overlay), R reload, 1/2/Q/Scroll weapon switching, dynamic recoil, muzzle flashes, bullet tracers, spark impacts, hitmarkers (headshot & body), and elimination banners.
- **3 Playable 3D Arenas:**
  - **Abandoned City:** Urban streets, wrecked cars, shipping containers, brick buildings with climbable stairs & rooftops.
  - **Desert Fortress:** Sandstone citadel, corner watchtowers, narrow chokepoint corridors, stacked wooden crates.
  - **Futuristic Arena:** Neon cyber complex, energy barriers, multi-level decks, and live synchronized **moving platforms**.
- **5 Weapon Categories + Skins:** Assault Rifle (`VX-47 Striker`), SMG (`Kestrel-9`), Shotgun (`Breacher-12`), Sniper Rifle (`Longbow .50`), and Pistol (`Sidearm P22`), plus unlockable weapon & operator skins.
- **Authoritative Online Multiplayer (Socket.IO):** Public matchmaking, Private Rooms with 6-character codes & invite links, Team Deathmatch, Free-for-All, 1v1 Duel, Practice vs AI Bots, server-side raycast damage validation, anti-speed/teleport checks, ammo/reload validation, live scoreboard (`Tab`), reconnection support, and rematch voting.
- **PostgreSQL Progression & Leaderboards:** Guest & registered accounts (bcrypt + JWT), XP/Levels, Daily Missions, Achievements, Global & Weekly Leaderboards.
- **Mobile Touch Support:** Virtual left joystick, right-side touch-drag camera look, Shoot (with drag-aim), ADS, Jump, Crouch, Reload, and Weapon Swap controls.

## Quick Start

```bash
npm install
npm run dev
```

- Client (Vite): `http://localhost:5173`
- Server (Express + Socket.IO): `http://localhost:3001`

## PostgreSQL Configuration

Copy `.env.example` to `.env` and set `DATABASE_URL`:

```env
PORT=3001
JWT_SECRET=your_production_secret
DATABASE_URL=postgresql://postgres:password@localhost:5432/strikezone
```

> **Local Fallback:** If `DATABASE_URL` is omitted or PostgreSQL is unavailable locally, the server automatically runs `pg-mem` (an in-process PostgreSQL SQL engine) with JSON snapshot persistence in `server/data/db-snapshot.json` so all accounts, stats, and leaderboards work immediately.

## Production Build & Deployment

```bash
npm run build
npm start
```

In production, Express serves the compiled Vite frontend from `dist/client` alongside `/api` and Socket.IO on a single port (`PORT`, default `3001`), making it ready for Render, Railway, Fly.io, or any Node.js host with a managed PostgreSQL instance.
