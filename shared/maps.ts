import type { MapBoxDef, MapDefinition, MapId, MovingPlatformDef, Vec3 } from './types.js';

function createStairs(
  prefix: string,
  startX: number,
  startY: number,
  startZ: number,
  dirX: number,
  dirZ: number,
  steps: number,
  stepW: number,
  stepH: number,
  stepD: number,
  style: MapBoxDef['style']
): MapBoxDef[] {
  const result: MapBoxDef[] = [];
  for (let i = 0; i < steps; i++) {
    const h = (i + 1) * stepH;
    result.push({
      id: `${prefix}_step_${i}`,
      x: startX + dirX * (i * stepD),
      y: startY + h * 0.5,
      z: startZ + dirZ * (i * stepD),
      w: dirX !== 0 ? stepD : stepW,
      h,
      d: dirZ !== 0 ? stepD : stepW,
      style
    });
  }
  return result;
}

function createPerimeterWalls(halfW: number, halfD: number, height: number, style: MapBoxDef['style']): MapBoxDef[] {
  const t = 2;
  return [
    { id: 'wall_n', x: 0, y: height / 2, z: -halfD - t / 2, w: halfW * 2 + t * 2, h: height, d: t, style },
    { id: 'wall_s', x: 0, y: height / 2, z: halfD + t / 2, w: halfW * 2 + t * 2, h: height, d: t, style },
    { id: 'wall_w', x: -halfW - t / 2, y: height / 2, z: 0, w: t, h: height, d: halfD * 2, style },
    { id: 'wall_e', x: halfW + t / 2, y: height / 2, z: 0, w: t, h: height, d: halfD * 2, style }
  ];
}

function createCar(id: string, x: number, z: number, rotY = 0): MapBoxDef[] {
  // Axis-aligned car approximations so server & client AABB match cleanly
  const isRotated = Math.abs(Math.sin(rotY)) > 0.7;
  const w = isRotated ? 2.2 : 4.4;
  const d = isRotated ? 4.4 : 2.2;
  return [
    { id: `${id}_body`, x, y: 0.55, z, w, h: 1.1, d, style: 'car_paint' },
    { id: `${id}_cabin`, x, y: 1.38, z, w: w * 0.58, h: 0.65, d: d * 0.76, style: 'metal_rust' }
  ];
}

const ABANDONED_CITY: MapDefinition = {
  id: 'abandoned_city',
  name: 'ABANDONED CITY',
  subtitle: 'Sector 04 // Overcast Urban Ruins',
  description: 'War-torn downtown district with wrecked vehicles, cargo containers, concrete cover, and climbable building rooftops.',
  themeColor: '#f59e0b',
  skyTop: '#1e293b',
  skyBottom: '#64748b',
  fogColor: '#475569',
  fogDensity: 0.0085,
  ambientColor: '#cbd5e1',
  ambientIntensity: 0.75,
  sunColor: '#fde68a',
  sunIntensity: 1.35,
  sunPos: { x: 35, y: 55, z: 25 },
  bounds: { halfWidth: 44, halfDepth: 44, ceiling: 28 },
  floorStyle: 'asphalt',
  boxes: [
    ...createPerimeterWalls(44, 44, 9, 'concrete'),

    // Central raised street divider & concrete barricades
    { id: 'city_median_n', x: 0, y: 0.65, z: -10, w: 1.4, h: 1.3, d: 10, style: 'concrete' },
    { id: 'city_median_s', x: 0, y: 0.65, z: 10, w: 1.4, h: 1.3, d: 10, style: 'concrete' },
    { id: 'city_center_bunker', x: 0, y: 0.85, z: 0, w: 4.5, h: 1.7, d: 4.5, style: 'concrete' },

    // Shipping containers (blue & orange)
    { id: 'cont_1', x: -12, y: 1.6, z: -4, w: 3.2, h: 3.2, d: 8.4, style: 'container_blue' },
    { id: 'cont_2', x: 12, y: 1.6, z: 4, w: 3.2, h: 3.2, d: 8.4, style: 'container_orange' },
    { id: 'cont_3', x: -15, y: 1.6, z: 16, w: 8.2, h: 3.2, d: 3.2, style: 'container_orange' },
    { id: 'cont_4', x: 15, y: 1.6, z: -16, w: 8.2, h: 3.2, d: 3.2, style: 'container_blue' },
    // Stacked upper container accessible via ramp/stairs
    { id: 'cont_5_top', x: -12, y: 4.8, z: -4, w: 3.2, h: 3.2, d: 8.4, style: 'container_orange' },

    // Wrecked vehicles along avenue
    ...createCar('car_nw', -5, -16, 0),
    ...createCar('car_se', 5, 16, 0),
    ...createCar('car_mid_w', -6, 6, Math.PI / 2),
    ...createCar('car_mid_e', 6, -6, Math.PI / 2),

    // West Warehouse Building (with rooftop & stairs)
    { id: 'bldg_w_wall_n', x: -29, y: 2.5, z: -12, w: 14, h: 5, d: 1.2, style: 'brick' },
    { id: 'bldg_w_wall_s', x: -29, y: 2.5, z: 4, w: 14, h: 5, d: 1.2, style: 'brick' },
    { id: 'bldg_w_wall_w', x: -35.4, y: 2.5, z: -4, w: 1.2, h: 5, d: 15, style: 'brick' },
    { id: 'bldg_w_pillar_e1', x: -22.6, y: 2.5, z: -9, w: 1.2, h: 5, d: 5, style: 'brick' },
    { id: 'bldg_w_pillar_e2', x: -22.6, y: 2.5, z: 1, w: 1.2, h: 5, d: 5, style: 'brick' },
    { id: 'bldg_w_roof', x: -29, y: 5.3, z: -4, w: 14.4, h: 0.6, d: 17, style: 'concrete' },
    { id: 'bldg_w_parapet_e', x: -22.2, y: 6.1, z: -4, w: 0.5, h: 1.0, d: 17, style: 'concrete' },
    ...createStairs('bldg_w_stairs', -29, 0, 12.5, 0, -1, 10, 3.2, 0.56, 0.8, 'concrete'),

    // East Office Building (with rooftop & stairs)
    { id: 'bldg_e_wall_n', x: 29, y: 2.5, z: -4, w: 14, h: 5, d: 1.2, style: 'brick' },
    { id: 'bldg_e_wall_s', x: 29, y: 2.5, z: 12, w: 14, h: 5, d: 1.2, style: 'brick' },
    { id: 'bldg_e_wall_e', x: 35.4, y: 2.5, z: 4, w: 1.2, h: 5, d: 15, style: 'brick' },
    { id: 'bldg_e_pillar_w1', x: 22.6, y: 2.5, z: -1, w: 1.2, h: 5, d: 5, style: 'brick' },
    { id: 'bldg_e_pillar_w2', x: 22.6, y: 2.5, z: 9, w: 1.2, h: 5, d: 5, style: 'brick' },
    { id: 'bldg_e_roof', x: 29, y: 5.3, z: 4, w: 14.4, h: 0.6, d: 17, style: 'concrete' },
    { id: 'bldg_e_parapet_w', x: 22.2, y: 6.1, z: 4, w: 0.5, h: 1.0, d: 17, style: 'concrete' },
    ...createStairs('bldg_e_stairs', 29, 0, -12.5, 0, 1, 10, 3.2, 0.56, 0.8, 'concrete'),

    // North & South Spawn Cover Blocks
    { id: 'cover_n1', x: -10, y: 1.1, z: -30, w: 5, h: 2.2, d: 1.4, style: 'concrete' },
    { id: 'cover_n2', x: 10, y: 1.1, z: -30, w: 5, h: 2.2, d: 1.4, style: 'concrete' },
    { id: 'cover_s1', x: -10, y: 1.1, z: 30, w: 5, h: 2.2, d: 1.4, style: 'concrete' },
    { id: 'cover_s2', x: 10, y: 1.1, z: 30, w: 5, h: 2.2, d: 1.4, style: 'concrete' },

    // Wooden supply crates
    { id: 'crate_c1', x: -3, y: 0.7, z: -3, w: 1.4, h: 1.4, d: 1.4, style: 'wood_crate' },
    { id: 'crate_c2', x: 3, y: 0.7, z: 3, w: 1.4, h: 1.4, d: 1.4, style: 'wood_crate' },
    { id: 'crate_c3', x: -26, y: 6.3, z: -4, w: 1.4, h: 1.4, d: 1.4, style: 'wood_crate' },
    { id: 'crate_c4', x: 26, y: 6.3, z: 4, w: 1.4, h: 1.4, d: 1.4, style: 'wood_crate' }
  ],
  movingPlatforms: [],
  pointLights: [
    { x: 0, y: 6, z: 0, color: '#fbbf24', intensity: 1.2, distance: 26 },
    { x: -28, y: 3.8, z: -4, color: '#38bdf8', intensity: 1.1, distance: 22 },
    { x: 28, y: 3.8, z: 4, color: '#f97316', intensity: 1.1, distance: 22 }
  ],
  spawns: [
    { x: -18, y: 1.2, z: -35, yaw: 0, team: 'alpha' },
    { x: 0, y: 1.2, z: -37, yaw: 0, team: 'alpha' },
    { x: 18, y: 1.2, z: -35, yaw: 0, team: 'alpha' },
    { x: -30, y: 1.2, z: -26, yaw: -Math.PI / 4, team: 'alpha' },
    { x: -18, y: 1.2, z: 35, yaw: Math.PI, team: 'omega' },
    { x: 0, y: 1.2, z: 37, yaw: Math.PI, team: 'omega' },
    { x: 18, y: 1.2, z: 35, yaw: Math.PI, team: 'omega' },
    { x: 30, y: 1.2, z: 26, yaw: Math.PI * 0.75, team: 'omega' },
    { x: -30, y: 6.8, z: -4, yaw: -Math.PI / 2, team: 'ffa' },
    { x: 30, y: 6.8, z: 4, yaw: Math.PI / 2, team: 'ffa' },
    { x: 0, y: 1.2, z: -24, yaw: 0, team: 'ffa' },
    { x: 0, y: 1.2, z: 24, yaw: Math.PI, team: 'ffa' }
  ]
};

const DESERT_FORTRESS: MapDefinition = {
  id: 'desert_fortress',
  name: 'DESERT FORTRESS',
  subtitle: 'Al-Qasr // Sunlit Sandstone Citadel',
  description: 'Ancient fortified desert stronghold with elevated stone ramparts, narrow flanking corridors, towers, and wooden supply crates.',
  themeColor: '#f97316',
  skyTop: '#0284c7',
  skyBottom: '#fed7aa',
  fogColor: '#e7c697',
  fogDensity: 0.007,
  ambientColor: '#fef3c7',
  ambientIntensity: 0.85,
  sunColor: '#fffbeb',
  sunIntensity: 1.6,
  sunPos: { x: 45, y: 60, z: -30 },
  bounds: { halfWidth: 42, halfDepth: 42, ceiling: 28 },
  floorStyle: 'sand',
  boxes: [
    ...createPerimeterWalls(42, 42, 10, 'sandstone'),

    // Central Citadel Courtyard Platform & Pillars
    { id: 'fort_center_base', x: 0, y: 1.0, z: 0, w: 10, h: 2.0, d: 10, style: 'sandstone' },
    ...createStairs('fort_stairs_n', 0, 0, -9.2, 0, 1, 5, 3.2, 0.4, 0.9, 'sandstone'),
    ...createStairs('fort_stairs_s', 0, 0, 9.2, 0, -1, 5, 3.2, 0.4, 0.9, 'sandstone'),
    { id: 'fort_center_obelisk', x: 0, y: 3.4, z: 0, w: 2.2, h: 2.8, d: 2.2, style: 'stone_dark' },

    // Four Corner Watchtowers with stairs
    { id: 'tower_nw_base', x: -28, y: 2.2, z: -28, w: 9, h: 4.4, d: 9, style: 'sandstone' },
    { id: 'tower_nw_cap', x: -28, y: 5.0, z: -32, w: 9, h: 1.2, d: 1.0, style: 'stone_dark' },
    ...createStairs('tower_nw_stairs', -20, 0, -28, -1, 0, 8, 2.6, 0.55, 0.8, 'sandstone'),

    { id: 'tower_ne_base', x: 28, y: 2.2, z: -28, w: 9, h: 4.4, d: 9, style: 'sandstone' },
    { id: 'tower_ne_cap', x: 28, y: 5.0, z: -32, w: 9, h: 1.2, d: 1.0, style: 'stone_dark' },
    ...createStairs('tower_ne_stairs', 20, 0, -28, 1, 0, 8, 2.6, 0.55, 0.8, 'sandstone'),

    { id: 'tower_sw_base', x: -28, y: 2.2, z: 28, w: 9, h: 4.4, d: 9, style: 'sandstone' },
    { id: 'tower_sw_cap', x: -28, y: 5.0, z: 32, w: 9, h: 1.2, d: 1.0, style: 'stone_dark' },
    ...createStairs('tower_sw_stairs', -20, 0, 28, -1, 0, 8, 2.6, 0.55, 0.8, 'sandstone'),

    { id: 'tower_se_base', x: 28, y: 2.2, z: 28, w: 9, h: 4.4, d: 9, style: 'sandstone' },
    { id: 'tower_se_cap', x: 28, y: 5.0, z: 32, w: 9, h: 1.2, d: 1.0, style: 'stone_dark' },
    ...createStairs('tower_se_stairs', 20, 0, 28, 1, 0, 8, 2.6, 0.55, 0.8, 'sandstone'),

    // Narrow Side Passages & Inner Stone Walls
    { id: 'fort_wall_w1', x: -16, y: 2.4, z: -8, w: 2.0, h: 4.8, d: 12, style: 'sandstone' },
    { id: 'fort_wall_w2', x: -16, y: 2.4, z: 8, w: 2.0, h: 4.8, d: 12, style: 'sandstone' },
    { id: 'fort_wall_e1', x: 16, y: 2.4, z: -8, w: 2.0, h: 4.8, d: 12, style: 'sandstone' },
    { id: 'fort_wall_e2', x: 16, y: 2.4, z: 8, w: 2.0, h: 4.8, d: 12, style: 'sandstone' },

    // Side corridor chokepoints
    { id: 'fort_choke_w', x: -31, y: 2.0, z: 0, w: 12, h: 4.0, d: 2.2, style: 'stone_dark' },
    { id: 'fort_choke_e', x: 31, y: 2.0, z: 0, w: 12, h: 4.0, d: 2.2, style: 'stone_dark' },

    // Wooden Crate Clusters
    { id: 'df_crate_1', x: -8, y: 0.75, z: -14, w: 1.5, h: 1.5, d: 1.5, style: 'wood_crate' },
    { id: 'df_crate_2', x: -6.4, y: 0.75, z: -14, w: 1.5, h: 1.5, d: 1.5, style: 'wood_crate' },
    { id: 'df_crate_3', x: -7.2, y: 2.25, z: -14, w: 1.5, h: 1.5, d: 1.5, style: 'wood_crate' },
    { id: 'df_crate_4', x: 8, y: 0.75, z: 14, w: 1.5, h: 1.5, d: 1.5, style: 'wood_crate' },
    { id: 'df_crate_5', x: 6.4, y: 0.75, z: 14, w: 1.5, h: 1.5, d: 1.5, style: 'wood_crate' },
    { id: 'df_crate_6', x: 7.2, y: 2.25, z: 14, w: 1.5, h: 1.5, d: 1.5, style: 'wood_crate' },
    { id: 'df_crate_7', x: -24, y: 0.85, z: -8, w: 1.7, h: 1.7, d: 1.7, style: 'wood_crate' },
    { id: 'df_crate_8', x: 24, y: 0.85, z: 8, w: 1.7, h: 1.7, d: 1.7, style: 'wood_crate' }
  ],
  movingPlatforms: [],
  pointLights: [
    { x: 0, y: 5.5, z: 0, color: '#fb923c', intensity: 1.1, distance: 25 },
    { x: -28, y: 6.5, z: -28, color: '#fde047', intensity: 0.9, distance: 20 },
    { x: 28, y: 6.5, z: 28, color: '#fde047', intensity: 0.9, distance: 20 }
  ],
  spawns: [
    { x: -12, y: 1.2, z: -34, yaw: 0, team: 'alpha' },
    { x: 0, y: 1.2, z: -34, yaw: 0, team: 'alpha' },
    { x: 12, y: 1.2, z: -34, yaw: 0, team: 'alpha' },
    { x: -35, y: 1.2, z: -15, yaw: -Math.PI / 3, team: 'alpha' },
    { x: -12, y: 1.2, z: 34, yaw: Math.PI, team: 'omega' },
    { x: 0, y: 1.2, z: 34, yaw: Math.PI, team: 'omega' },
    { x: 12, y: 1.2, z: 34, yaw: Math.PI, team: 'omega' },
    { x: 35, y: 1.2, z: 15, yaw: Math.PI * 0.65, team: 'omega' },
    { x: -28, y: 5.6, z: -28, yaw: -Math.PI * 0.75, team: 'ffa' },
    { x: 28, y: 5.6, z: 28, yaw: Math.PI * 0.25, team: 'ffa' },
    { x: -35, y: 1.2, z: 10, yaw: -Math.PI / 2, team: 'ffa' },
    { x: 35, y: 1.2, z: -10, yaw: Math.PI / 2, team: 'ffa' }
  ]
};

const FUTURISTIC_ARENA: MapDefinition = {
  id: 'futuristic_arena',
  name: 'FUTURISTIC ARENA',
  subtitle: 'Aegis Grid // Neon Cyber Complex',
  description: 'High-tech competitive arena featuring holographic neon geometry, multi-level walkways, energy barriers, and live moving platforms.',
  themeColor: '#06b6d4',
  skyTop: '#030712',
  skyBottom: '#1e1b4b',
  fogColor: '#0f172a',
  fogDensity: 0.009,
  ambientColor: '#94a3b8',
  ambientIntensity: 0.75,
  sunColor: '#38bdf8',
  sunIntensity: 1.25,
  sunPos: { x: 25, y: 55, z: 30 },
  bounds: { halfWidth: 42, halfDepth: 42, ceiling: 30 },
  floorStyle: 'neon_floor',
  boxes: [
    ...createPerimeterWalls(42, 42, 10, 'cyber_wall'),

    // Central Elevated Cyber Core
    { id: 'cyber_core_base', x: 0, y: 1.4, z: 0, w: 9, h: 2.8, d: 9, style: 'cyber_wall', emissive: '#06b6d4' },
    { id: 'cyber_core_pylon', x: 0, y: 5.2, z: 0, w: 2.0, h: 4.8, d: 2.0, style: 'cyber_pillar', emissive: '#a855f7' },
    ...createStairs('cyber_ramp_w', -9.0, 0, 0, 1, 0, 7, 3.0, 0.4, 0.7, 'cyber_wall'),
    ...createStairs('cyber_ramp_e', 9.0, 0, 0, -1, 0, 7, 3.0, 0.4, 0.7, 'cyber_wall'),

    // High Wing Walkways (North & South)
    { id: 'cyber_deck_n', x: 0, y: 3.6, z: -22, w: 26, h: 0.8, d: 6, style: 'cyber_wall', emissive: '#22d3ee' },
    { id: 'cyber_deck_s', x: 0, y: 3.6, z: 22, w: 26, h: 0.8, d: 6, style: 'cyber_wall', emissive: '#ec4899' },
    ...createStairs('cyber_deck_n_stairs_w', -18.5, 0, -22, 1, 0, 8, 3.2, 0.45, 0.75, 'cyber_wall'),
    ...createStairs('cyber_deck_s_stairs_e', 18.5, 0, 22, -1, 0, 8, 3.2, 0.45, 0.75, 'cyber_wall'),

    // Energy Pillars & Holographic Cover
    { id: 'pillar_nw', x: -18, y: 3.5, z: -12, w: 2.4, h: 7.0, d: 2.4, style: 'cyber_pillar', emissive: '#06b6d4' },
    { id: 'pillar_ne', x: 18, y: 3.5, z: -12, w: 2.4, h: 7.0, d: 2.4, style: 'cyber_pillar', emissive: '#a855f7' },
    { id: 'pillar_sw', x: -18, y: 3.5, z: 12, w: 2.4, h: 7.0, d: 2.4, style: 'cyber_pillar', emissive: '#ec4899' },
    { id: 'pillar_se', x: 18, y: 3.5, z: 12, w: 2.4, h: 7.0, d: 2.4, style: 'cyber_pillar', emissive: '#06b6d4' },

    // Low tactical energy barriers
    { id: 'barrier_1', x: -10, y: 0.75, z: -11, w: 5.0, h: 1.5, d: 0.7, style: 'energy_glass', emissive: '#22d3ee' },
    { id: 'barrier_2', x: 10, y: 0.75, z: 11, w: 5.0, h: 1.5, d: 0.7, style: 'energy_glass', emissive: '#ec4899' },
    { id: 'barrier_3', x: -26, y: 0.9, z: 0, w: 1.2, h: 1.8, d: 8.0, style: 'cyber_wall', emissive: '#22d3ee' },
    { id: 'barrier_4', x: 26, y: 0.9, z: 0, w: 1.2, h: 1.8, d: 8.0, style: 'cyber_wall', emissive: '#a855f7' }
  ],
  movingPlatforms: [
    {
      id: 'lift_west',
      baseX: -12,
      baseY: 2.4,
      baseZ: 0,
      w: 4.6,
      h: 0.6,
      d: 4.6,
      axis: 'y',
      amplitude: 1.6,
      speed: 1.1,
      phase: 0,
      emissive: '#06b6d4'
    },
    {
      id: 'lift_east',
      baseX: 12,
      baseY: 2.4,
      baseZ: 0,
      w: 4.6,
      h: 0.6,
      d: 4.6,
      axis: 'y',
      amplitude: 1.6,
      speed: 1.1,
      phase: Math.PI,
      emissive: '#ec4899'
    },
    {
      id: 'shuttle_north',
      baseX: 0,
      baseY: 3.6,
      baseZ: -11,
      w: 5.2,
      h: 0.6,
      d: 4.0,
      axis: 'x',
      amplitude: 8.5,
      speed: 0.85,
      phase: 0,
      emissive: '#a855f7'
    },
    {
      id: 'shuttle_south',
      baseX: 0,
      baseY: 3.6,
      baseZ: 11,
      w: 5.2,
      h: 0.6,
      d: 4.0,
      axis: 'x',
      amplitude: 8.5,
      speed: 0.85,
      phase: Math.PI,
      emissive: '#22d3ee'
    }
  ],
  pointLights: [
    { x: 0, y: 7, z: 0, color: '#06b6d4', intensity: 1.8, distance: 30 },
    { x: 0, y: 6, z: -22, color: '#22d3ee', intensity: 1.4, distance: 26 },
    { x: 0, y: 6, z: 22, color: '#ec4899', intensity: 1.4, distance: 26 },
    { x: -18, y: 5, z: 0, color: '#a855f7', intensity: 1.2, distance: 24 },
    { x: 18, y: 5, z: 0, color: '#06b6d4', intensity: 1.2, distance: 24 }
  ],
  spawns: [
    { x: -16, y: 1.2, z: -34, yaw: 0, team: 'alpha' },
    { x: 0, y: 1.2, z: -35, yaw: 0, team: 'alpha' },
    { x: 16, y: 1.2, z: -34, yaw: 0, team: 'alpha' },
    { x: -32, y: 1.2, z: -20, yaw: -Math.PI / 4, team: 'alpha' },
    { x: -16, y: 1.2, z: 34, yaw: Math.PI, team: 'omega' },
    { x: 0, y: 1.2, z: 35, yaw: Math.PI, team: 'omega' },
    { x: 16, y: 1.2, z: 34, yaw: Math.PI, team: 'omega' },
    { x: 32, y: 1.2, z: 20, yaw: Math.PI * 0.75, team: 'omega' },
    { x: 0, y: 5.0, z: -22, yaw: 0, team: 'ffa' },
    { x: 0, y: 5.0, z: 22, yaw: Math.PI, team: 'ffa' },
    { x: -33, y: 1.2, z: 0, yaw: -Math.PI / 2, team: 'ffa' },
    { x: 33, y: 1.2, z: 0, yaw: Math.PI / 2, team: 'ffa' }
  ]
};

export const MAPS: Record<MapId, MapDefinition> = {
  abandoned_city: ABANDONED_CITY,
  desert_fortress: DESERT_FORTRESS,
  futuristic_arena: FUTURISTIC_ARENA
};

export const MAP_LIST: MapDefinition[] = [
  ABANDONED_CITY,
  DESERT_FORTRESS,
  FUTURISTIC_ARENA
];

export function getMovingPlatformPosition(plat: MovingPlatformDef, matchElapsedSec: number): Vec3 {
  const offset = Math.sin(matchElapsedSec * plat.speed + plat.phase) * plat.amplitude;
  return {
    x: plat.baseX + (plat.axis === 'x' ? offset : 0),
    y: plat.baseY + (plat.axis === 'y' ? offset : 0),
    z: plat.baseZ + (plat.axis === 'z' ? offset : 0)
  };
}
