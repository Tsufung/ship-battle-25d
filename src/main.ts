import './style.css';
import { SEA_STATE_LABELS, type SeaStateId } from './physics/gerstnerWaves';
import type { QualityMode, WeatherPresetId } from './types';
import { NavalBattleWorld, SHIP_CLASS_ORDER, SHIP_SPECS } from './world/navalWorld';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function formatClock(hoursFloat: number): string {
  const hNorm = ((hoursFloat % 24) + 24) % 24;
  const hh = Math.floor(hNorm);
  const mm = Math.floor((hNorm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function compassLabel(deg: number): string {
  const dirs = ['Đ', 'ĐN', 'N', 'TN', 'T', 'TB', 'B', 'ĐB'];
  const idx = Math.round((deg % 360) / 45) % 8;
  return `${Math.round(deg)}° ${dirs[idx]}`;
}

function damageStatusText(pct: number, sinking: boolean, capsized: boolean, mastSnapped: boolean): string {
  if (capsized) return `${pct}% (LẬT TÀU!)`;
  if (sinking || pct >= 99) return `${pct}% (Đang chìm & vỡ mảnh)`;
  if (mastSnapped || pct >= 74) return `${pct}% (Gãy cột & ngập nước)`;
  if (pct >= 50) return `${pct}% (Rách buồm & nước tràn boong)`;
  if (pct >= 20) return `${pct}% (Thủng thân & vỡ gỗ)`;
  return `${pct}% (Nguyên vẹn)`;
}

async function bootstrap(): Promise<void> {
  const world = new NavalBattleWorld();
  (window as unknown as { __SHIP_BATTLE__: NavalBattleWorld }).__SHIP_BATTLE__ = world;

  const barFill = $('boot-bar-fill');
  const bootStatus = $('boot-status');

  await world.init(
    $('canvas-stage'),
    {
      root: $('mobile-touch-hud'),
      leftZone: $('joy-left-zone'),
      leftKnob: $('joy-left-knob'),
      rightZone: $('joy-right-zone'),
      rightKnob: $('joy-right-knob'),
      fireBtn: $<HTMLButtonElement>('btn-touch-fire'),
      reloadLabel: $('lbl-touch-reload'),
    },
    (pct, label) => {
      barFill.style.width = `${pct}%`;
      bootStatus.textContent = label;
    }
  );

  setTimeout(() => {
    $('boot-loader').classList.add('hidden');
  }, 180);

  // Alert toast banner for Rogue Wave / Capsize warnings
  let alertTimeout: number | null = null;
  const showBanner = (msg: string) => {
    const el = $('naval-alert-banner');
    el.textContent = msg;
    el.classList.remove('hidden');
    if (alertTimeout) window.clearTimeout(alertTimeout);
    alertTimeout = window.setTimeout(() => el.classList.add('hidden'), 4800);
  };
  world.onBannerAlert = showBanner;

  // On narrow mobile screens, start with the drawer collapsed so Dual Joysticks + 2.5D Ocean have 100% space!
  const panel = $('director-panel');
  const toggleBtn = $('btn-toggle-panel');
  const setCollapsed = (collapsed: boolean) => {
    panel.classList.toggle('collapsed', collapsed);
    document.body.classList.toggle('panel-is-collapsed', collapsed);
    toggleBtn.textContent = collapsed ? '▴' : '▾';
  };
  if (window.innerWidth <= 820) {
    setCollapsed(true);
  }

  $('panel-header-toggle').addEventListener('click', () => {
    setCollapsed(!panel.classList.contains('collapsed'));
  });

  // 5-Ship Selector with Mass & Draft specs
  const shipGrid = $('ship-selector-grid');
  const renderShipButtons = () => {
    shipGrid.innerHTML = '';
    for (const id of SHIP_CLASS_ORDER) {
      const spec = SHIP_SPECS[id];
      const btn = document.createElement('button');
      btn.className = `ship-pick-btn ${world.selectedShipId === id ? 'active' : ''}`;
      btn.innerHTML = `
        <span>
          <strong>${spec.vesselTitle}</strong><br/>
          <small style="opacity:0.78">${spec.nameVi} • ${spec.massTons} tấn • Mớn ${spec.draftMeters}m</small>
        </span>
        <span class="ship-faction-tag ${spec.faction}">${spec.faction === 'pirate' ? 'Cướp Biển' : 'Hải Quân'}</span>
      `;
      btn.addEventListener('click', () => {
        void world.audio.unlock();
        world.selectShip(id);
        syncUiFromWorld();
      });
      shipGrid.appendChild(btn);
    }
  };

  // Tabs
  const tabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab-btn'));
  const tabPanes = Array.from(document.querySelectorAll<HTMLElement>('.tab-pane'));
  for (const btn of tabBtns) {
    btn.addEventListener('click', () => {
      void world.audio.unlock();
      const target = btn.dataset.tab!;
      tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
      tabPanes.forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
    });
  }

  // Audio Toggle
  const updateAudioButtons = () => {
    const active = world.audio.isReady && !world.audio.settings.muted;
    $('btn-audio-quick').classList.toggle('active', active);
    $('btn-audio-quick').innerHTML = active
      ? '🔊 <span id="lbl-audio-quick">SFX: BẬT</span>'
      : '🔇 <span id="lbl-audio-quick">Bật âm</span>';
    $('btn-audio-master').textContent = active ? '🔊 Âm Thanh Không Gian: BẬT' : '🔇 Bật Âm Thanh Không Gian';
    $('btn-audio-master').classList.toggle('accent-emerald', active);
  };

  const toggleAudio = async () => {
    if (!world.audio.isReady) {
      await world.audio.unlock();
      world.audio.settings.muted = false;
    } else {
      world.audio.settings.muted = !world.audio.settings.muted;
    }
    world.audio.syncMix();
    updateAudioButtons();
  };

  $('btn-audio-quick').addEventListener('click', () => void toggleAudio());
  $('btn-audio-master').addEventListener('click', () => void toggleAudio());
  window.addEventListener('pointerdown', () => setTimeout(updateAudioButtons, 150), { once: true });

  $('btn-rogue-quick').addEventListener('click', () => world.summonRogueWave());
  $('btn-summon-rogue').addEventListener('click', () => world.summonRogueWave());
  $('btn-zoom-in').addEventListener('click', () => world.zoomBy(1.18));
  $('btn-zoom-out').addEventListener('click', () => world.zoomBy(0.84));
  $('btn-cam-follow').addEventListener('click', () => {
    world.cameraFollow = !world.cameraFollow;
    syncUiFromWorld();
  });

  // Tab 1: Ship, Patrol, Aim HUD & Cargo Load
  $('btn-toggle-patrol').addEventListener('click', () => {
    world.setFleetPatrol(!world.fleetPatrol);
    syncUiFromWorld();
  });
  $('btn-toggle-aimhud').addEventListener('click', () => {
    world.showAimHud = !world.showAimHud;
    syncUiFromWorld();
  });

  const rngCargo = $<HTMLInputElement>('rng-cargo-load');
  rngCargo.addEventListener('input', () => {
    const val = Number(rngCargo.value);
    world.getSelectedShip().cargoLoad = val / 100;
    $('val-cargo-load').textContent = `${val}%`;
  });

  const rngWindSpd = $<HTMLInputElement>('rng-wind-speed');
  rngWindSpd.addEventListener('input', () => {
    world.env.windSpeed = Number(rngWindSpd.value) / 100;
    $('val-wind-speed').textContent = `${rngWindSpd.value}%`;
  });

  const rngWindDir = $<HTMLInputElement>('rng-wind-dir');
  rngWindDir.addEventListener('input', () => {
    world.env.windAngleDeg = Number(rngWindDir.value);
    $('val-wind-dir').textContent = compassLabel(world.env.windAngleDeg);
  });

  // Tab 2: Combat, Capsize, Damage & Sinking
  $('btn-fire-single').addEventListener('click', () => world.fireSelectedShip('single', true));
  $('btn-fire-broadside').addEventListener('click', () => world.fireSelectedShip('broadside', true));
  $('btn-water-splash').addEventListener('click', () => world.demoWaterSplash());
  $('btn-hit-hull').addEventListener('click', () => world.hitSelectedShip());

  const rngDamage = $<HTMLInputElement>('rng-damage');
  rngDamage.addEventListener('input', () => {
    void world.audio.unlock();
    const pct = Number(rngDamage.value);
    world.getSelectedShip().setDamage(pct / 100, world.vfx, world.audio);
    syncUiFromWorld();
  });

  document.querySelectorAll<HTMLButtonElement>('.chip-btn[data-dmg]').forEach((chip) => {
    chip.addEventListener('click', () => {
      void world.audio.unlock();
      const pct = Number(chip.dataset.dmg);
      const ship = world.getSelectedShip();
      if (pct === 0) ship.repairFull();
      else ship.setDamage(pct / 100, world.vfx, world.audio);
      syncUiFromWorld();
    });
  });

  $('btn-capsize-ship').addEventListener('click', () => {
    void world.audio.unlock();
    const s = world.getSelectedShip();
    s.roll = 1.42;
    s.triggerCapsize(1, world.vfx, world.audio);
    showBanner('🔄 Tàu đã vượt góc ổn định trọng tâm và LẬT NGHIÊNG trên mặt biển!');
    syncUiFromWorld();
  });

  $('btn-snap-mast').addEventListener('click', () => {
    void world.audio.unlock();
    world.getSelectedShip().snapMast(world.vfx, world.audio);
    syncUiFromWorld();
  });

  $('btn-sink-ship').addEventListener('click', () => {
    void world.audio.unlock();
    world.getSelectedShip().triggerSinking(world.vfx, world.audio);
    syncUiFromWorld();
  });

  $('btn-repair-ship').addEventListener('click', () => {
    void world.audio.unlock();
    world.getSelectedShip().repairFull();
    world.audio.playWoodCreak(0.85);
    syncUiFromWorld();
  });

  // Tab 3: Gerstner Sea States, Rogue Wave & Weather
  const seaBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.sea-btn[data-sea]'));
  const chkAutoSea = $<HTMLInputElement>('chk-auto-sea');

  for (const sb of seaBtns) {
    sb.addEventListener('click', () => {
      void world.audio.unlock();
      const st = sb.dataset.sea as SeaStateId;
      world.setSeaState(st, true);
      chkAutoSea.checked = false;
      syncUiFromWorld();
    });
  }

  chkAutoSea.addEventListener('change', () => {
    world.env.autoSeaState = chkAutoSea.checked;
    world.waves.autoSeaTransition = chkAutoSea.checked;
  });

  const weatherCards = Array.from(document.querySelectorAll<HTMLButtonElement>('.weather-card[data-weather]'));
  for (const card of weatherCards) {
    card.addEventListener('click', () => {
      void world.audio.unlock();
      weatherCards.forEach((c) => c.classList.toggle('active', c === card));
      world.applyWeatherPreset(card.dataset.weather as WeatherPresetId);
      syncUiFromWorld();
    });
  }

  $('btn-trigger-lightning').addEventListener('click', () => world.triggerLightningNow());

  const rngTime = $<HTMLInputElement>('rng-time');
  rngTime.addEventListener('input', () => {
    world.env.timeOfDay = Number(rngTime.value) / 10;
    $('val-time').textContent = formatClock(world.env.timeOfDay);
  });

  const chkAutoTime = $<HTMLInputElement>('chk-auto-time');
  chkAutoTime.addEventListener('change', () => {
    world.env.autoTimeCycle = chkAutoTime.checked;
  });

  const rngWaves = $<HTMLInputElement>('rng-waves');
  rngWaves.addEventListener('input', () => {
    const val = Number(rngWaves.value) / 100;
    world.waves.setRawWaveIntensity(val);
    world.env.autoSeaState = false;
    chkAutoSea.checked = false;
    $('val-waves').textContent = `${rngWaves.value}%`;
    syncUiFromWorld();
  });

  const rngRain = $<HTMLInputElement>('rng-rain');
  rngRain.addEventListener('input', () => {
    world.env.rainIntensity = Number(rngRain.value) / 100;
    $('val-rain').textContent = `${rngRain.value}%`;
  });

  const rngFog = $<HTMLInputElement>('rng-fog');
  rngFog.addEventListener('input', () => {
    world.env.fogDensity = Number(rngFog.value) / 100;
    $('val-fog').textContent = `${rngFog.value}%`;
  });

  // Tab 4: Spatial CC0 Audio & 60 FPS Quality
  $('btn-clear-debris').addEventListener('click', () => world.vfx.clearWreckage());

  const bindVol = (id: string, lblId: string, key: 'masterVolume' | 'ambienceVolume' | 'woodVolume') => {
    const el = $<HTMLInputElement>(id);
    el.addEventListener('input', () => {
      void world.audio.unlock();
      world.audio.settings[key] = Number(el.value) / 100;
      world.audio.syncMix();
      $(lblId).textContent = `${el.value}%`;
    });
  };
  bindVol('rng-vol-master', 'val-vol-master', 'masterVolume');
  bindVol('rng-vol-amb', 'val-vol-amb', 'ambienceVolume');
  bindVol('rng-vol-wood', 'val-vol-wood', 'woodVolume');

  document.querySelectorAll<HTMLButtonElement>('.sfx-btn[data-sfx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await world.audio.unlock();
      world.audio.settings.muted = false;
      world.audio.syncMix();
      updateAudioButtons();
      const s = world.getSelectedShip();
      switch (btn.dataset.sfx) {
        case 'wood':
          world.audio.playWoodCreak(1.0, s.x, s.y);
          break;
        case 'sail':
          world.audio.playSailFlap(1.0, s.x, s.y);
          break;
        case 'cannon':
          world.audio.playCannonFire(s.x, s.y, 1.0);
          break;
        case 'hit':
          world.audio.playHullImpact(s.x, s.y, 1.0);
          break;
        case 'crash':
          world.audio.playCollisionCrash(s.x, s.y, 1.0);
          world.audio.playGroundingScrape(s.x, s.y, 0.9);
          break;
        case 'splash':
          world.audio.playWaterSplash(s.x, s.y, 1.1);
          break;
        case 'sink':
          world.audio.playFloodingAndSinking(s.x, s.y);
          break;
        case 'thunder':
          world.audio.playThunder();
          break;
      }
    });
  });

  const selQuality = $<HTMLSelectElement>('sel-quality');
  selQuality.addEventListener('change', () => {
    world.setQualityMode(selQuality.value as QualityMode);
  });

  function syncUiFromWorld(): void {
    const ship = world.getSelectedShip();
    const dmgPct = Math.round(ship.damage * 100);

    $('hud-ship-name').textContent = ship.spec.vesselTitle;
    $('hud-hull-state').textContent = `Thân: ${100 - dmgPct}%`;
    $('hud-sea-state').textContent = SEA_STATE_LABELS[world.waves.seaState];

    $('btn-cam-follow').classList.toggle('active', world.cameraFollow);
    $('btn-toggle-patrol').classList.toggle('active', world.fleetPatrol && !world.controls.state.manualOverride);
    $('btn-toggle-patrol').textContent = world.controls.state.manualOverride
      ? '☸ Đang Lái Tay (WASD/Joy)'
      : world.fleetPatrol
        ? '⛵ AI Tự Hành: BẬT'
        : '⚓ Neo Đậu: DỪNG';

    $('btn-toggle-aimhud').classList.toggle('active', world.showAimHud);
    $('btn-toggle-aimhud').textContent = world.showAimHud ? '⊕ Tâm Đạn Đạo: BẬT' : '⊕ Tâm Đạn Đạo: TẮT';

    rngCargo.value = String(Math.round(ship.cargoLoad * 100));
    $('val-cargo-load').textContent = `${rngCargo.value}%`;

    rngDamage.value = String(dmgPct);
    $('val-damage').textContent = damageStatusText(dmgPct, ship.isSinking, ship.isCapsized, ship.mastSnapped);

    seaBtns.forEach((b) => b.classList.toggle('active', b.dataset.sea === world.waves.seaState));
    chkAutoSea.checked = world.waves.autoSeaTransition;

    rngWindSpd.value = String(Math.round(world.env.windSpeed * 100));
    $('val-wind-speed').textContent = `${rngWindSpd.value}%`;
    rngWindDir.value = String(Math.round(world.env.windAngleDeg));
    $('val-wind-dir').textContent = compassLabel(world.env.windAngleDeg);

    rngTime.value = String(Math.round(world.env.timeOfDay * 10));
    $('val-time').textContent = formatClock(world.env.timeOfDay);
    rngWaves.value = String(Math.round(world.waves.currentWaveIntensity * 100));
    $('val-waves').textContent = `${rngWaves.value}%`;
    rngRain.value = String(Math.round(world.env.rainIntensity * 100));
    $('val-rain').textContent = `${rngRain.value}%`;
    rngFog.value = String(Math.round(world.env.fogDensity * 100));
    $('val-fog').textContent = `${rngFog.value}%`;

    renderShipButtons();
    updateAudioButtons();
  }

  world.onStateChange = syncUiFromWorld;
  syncUiFromWorld();

  // Live 4Hz Telemetry (6DOF Roll/Pitch Degrees, Sea State, Grounding/Capsize Badge, FPS)
  setInterval(() => {
    const ship = world.getSelectedShip();
    const dmgPct = Math.round(ship.damage * 100);
    const rollDeg = Math.round((ship.roll * 180) / Math.PI);
    const pitchDeg = Math.round((ship.pitch * 180) / Math.PI);

    $('hud-fps-pill').textContent = `${world.stats.fps} FPS`;
    $('hud-sea-state').textContent = world.waves.rogue.active
      ? '🌊 SÓNG KHỔNG LỒ!'
      : SEA_STATE_LABELS[world.waves.seaState];
    $('hud-pose-info').textContent = `Nghiêng: ${rollDeg}° • Mũi: ${pitchDeg >= 0 ? '+' : ''}${pitchDeg}°`;
    $('hud-hull-state').textContent = `Thân: ${100 - dmgPct}%`;

    const tag = $('hud-physics-tag');
    if (ship.isCapsized) {
      tag.textContent = 'LẬT TÀU!';
      tag.classList.remove('hidden');
    } else if (ship.isGrounded) {
      tag.textContent = 'MẮC CẠN (Lùi S)';
      tag.classList.remove('hidden');
    } else if (ship.floodWater > 0.25) {
      tag.textContent = `NGẬP ${Math.round(ship.floodWater * 100)}%`;
      tag.classList.remove('hidden');
    } else {
      tag.classList.add('hidden');
    }

    seaBtns.forEach((b) => b.classList.toggle('active', b.dataset.sea === world.waves.seaState));
    rngWaves.value = String(Math.round(world.waves.currentWaveIntensity * 100));
    $('val-waves').textContent = `${rngWaves.value}%`;

    $('perf-readout').textContent = `FPS: ${world.stats.fps} • ${world.stats.frameTimeMs} ms • Hạt VFX: ${world.stats.activeParticles} • Chế độ: ${world.stats.qualityResolved === 'mobile60' ? 'Mobile 60FPS' : 'High'}`;
  }, 250);
}

void bootstrap();
