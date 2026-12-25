import './style.css';
import { SEA_STATE_LABELS, type SeaStateId } from './physics/gerstnerWaves';
import type { CameraViewMode } from './render3d/cameraRig3d';
import { ThreeNavalBattleWorld } from './render3d/threeNavalWorld';
import {
  AMMO_ORDER,
  AMMO_SPECS,
  isAmmoCompatibleWithShip,
  type AmmoTypeId,
} from './sim/ammoTypes';
import type { QualityMode, WeatherPresetId } from './types';
import { SHIP_CLASS_ORDER, SHIP_SPECS } from './world/shipSpecs';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function formatClock(hoursFloat: number): string {
  const hNorm = ((hoursFloat % 24) + 24) % 24;
  const hh = Math.floor(hNorm);
  const mm = Math.floor((hNorm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function compassLabel(deg: number): string {
  const dirs = ['Đ', 'ĐN', 'N', 'TN', 'T', 'TB', 'B', 'ĐB'];
  return `${Math.round(deg)}° ${dirs[Math.round((deg % 360) / 45) % 8]}`;
}

function damageStatusText(pct: number, sinking: boolean, capsized: boolean, mastSnapped: boolean): string {
  if (capsized) return `${pct}% (LẬT TÀU!)`;
  if (sinking || pct >= 99) return `${pct}% (Đang chìm & vỡ mảnh)`;
  if (mastSnapped || pct >= 75) return `${pct}% (Gãy cột & ngập nước)`;
  if (pct >= 50) return `${pct}% (Cháy boong & rách buồm)`;
  if (pct >= 20) return `${pct}% (Thủng mạn gỗ)`;
  return `${pct}% (Nguyên vẹn)`;
}

async function bootstrap(): Promise<void> {
  const world = new ThreeNavalBattleWorld();
  (window as unknown as { __SHIP_BATTLE__: ThreeNavalBattleWorld }).__SHIP_BATTLE__ = world;

  const barFill = $('boot-bar-fill');
  const bootStatus = $('boot-status');

  await world.init(
    $('canvas-stage'),
    {
      leftZone: $('joy-left-zone'),
      leftKnob: $('joy-left-knob'),
      firePortBtn: $<HTMLButtonElement>('btn-fire-port'),
      firePortLbl: $('lbl-fire-port'),
      fireStarBtn: $<HTMLButtonElement>('btn-fire-star'),
      fireStarLbl: $('lbl-fire-star'),
      sailStepUpBtn: $<HTMLButtonElement>('btn-sail-up'),
      sailStepDownBtn: $<HTMLButtonElement>('btn-sail-down'),
      sailReadout: $('lbl-sail-readout'),
    },
    (pct, label) => {
      barFill.style.width = `${pct}%`;
      bootStatus.textContent = label;
    }
  );

  setTimeout(() => {
    $('boot-loader').classList.add('hidden');
  }, 160);

  let alertTimeout: number | null = null;
  const showBanner = (msg: string) => {
    const el = $('naval-alert-banner');
    el.textContent = msg;
    el.classList.remove('hidden');
    if (alertTimeout) window.clearTimeout(alertTimeout);
    alertTimeout = window.setTimeout(() => el.classList.add('hidden'), 4600);
  };
  world.onBannerAlert = showBanner;

  // Developer Panel Collapse Toggle (starts collapsed on mobile, open on wide desktop)
  const panel = $('director-panel');
  const toggleBtn = $('btn-toggle-panel');
  const setCollapsed = (collapsed: boolean) => {
    panel.classList.toggle('collapsed', collapsed);
    document.body.classList.toggle('panel-is-collapsed', collapsed);
    toggleBtn.textContent = collapsed ? '▴' : '▾';
  };
  setCollapsed(window.innerWidth <= 920);

  $('panel-header-toggle').addEventListener('click', () => {
    setCollapsed(!panel.classList.contains('collapsed'));
  });

  // 3-Camera Mode Switcher
  const camBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.cam-btn[data-cam]'));
  for (const cb of camBtns) {
    cb.addEventListener('click', () => {
      void world.audio.unlock();
      world.setCameraMode(cb.dataset.cam as CameraViewMode);
      syncUi();
    });
  }

  // 5-Ammo Bar
  const ammoBar = $('ammo-bar');
  const renderAmmoBar = () => {
    const player = world.getSelectedShip();
    ammoBar.innerHTML = '';
    AMMO_ORDER.forEach((ammoId, idx) => {
      const spec = AMMO_SPECS[ammoId];
      const compat = isAmmoCompatibleWithShip(ammoId, player.spec.id);
      const btn = document.createElement('button');
      btn.className = `ammo-pill ${player.loadedAmmo === ammoId ? 'active' : ''} ${!compat ? 'locked' : ''}`;
      btn.title = `${spec.nameVi} — ${spec.roleVi}`;
      btn.innerHTML = `
        <span>${idx + 1}. ${spec.shortVi}${!compat ? ' 🔒' : ''}</span>
        <small>${spec.maxRange}m</small>
      `;
      btn.addEventListener('click', () => {
        void world.audio.unlock();
        world.sim.selectPlayerAmmo(ammoId);
        syncUi();
      });
      ammoBar.appendChild(btn);
    });

    const cur = AMMO_SPECS[player.loadedAmmo];
    $('ammo-detail-box').innerHTML = `
      <strong style="color:#e6ba67">${cur.nameVi}</strong> • Tầm: <strong>${cur.minRange}–${cur.maxRange}m</strong><br/>
      <span>${cur.roleVi}</span>
    `;
  };

  // 5-Ship Selector
  const shipGrid = $('ship-selector-grid');
  const renderShipButtons = () => {
    const player = world.getSelectedShip();
    shipGrid.innerHTML = '';
    for (const id of SHIP_CLASS_ORDER) {
      const spec = SHIP_SPECS[id];
      const compatShell = isAmmoCompatibleWithShip('explosive_shot', id);
      const btn = document.createElement('button');
      btn.className = `ship-pick-btn ${player.spec.id === id ? 'active' : ''}`;
      btn.innerHTML = `
        <span>
          <strong>${spec.vesselTitle}</strong><br/>
          <small style="opacity:0.78">${spec.massTons}T • Mớn ${spec.draftMeters}m • ${compatShell ? 'Pháo Nặng (Đạn Nổ)' : 'Pháo Nhẹ'}</small>
        </span>
        <span class="ship-faction-tag ${spec.faction}">${spec.faction === 'pirate' ? 'Cướp Biển' : 'Hải Quân'}</span>
      `;
      btn.addEventListener('click', () => {
        void world.audio.unlock();
        world.selectShip(id);
        syncUi();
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

  // Audio Controls
  const updateAudioBtns = () => {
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
    updateAudioBtns();
  };

  $('btn-audio-quick').addEventListener('click', () => void toggleAudio());
  $('btn-audio-master').addEventListener('click', () => void toggleAudio());
  window.addEventListener('pointerdown', () => setTimeout(updateAudioBtns, 150), { once: true });

  $('btn-rogue-quick').addEventListener('click', () => world.summonRogueWave());
  $('btn-summon-rogue').addEventListener('click', () => world.summonRogueWave());
  $('btn-zoom-in').addEventListener('click', () => world.cameraRig.zoomBy(0.85));
  $('btn-zoom-out').addEventListener('click', () => world.cameraRig.zoomBy(1.18));

  // Tab 1: AI, Broadside Arcs, Cargo & Wind
  $('btn-toggle-aicombat').addEventListener('click', () => {
    world.sim.aiCombatEnabled = !world.sim.aiCombatEnabled;
    syncUi();
  });
  $('btn-toggle-aipatrol').addEventListener('click', () => {
    world.sim.aiPatrolEnabled = !world.sim.aiPatrolEnabled;
    syncUi();
  });
  $('btn-toggle-arcs').addEventListener('click', () => {
    world.showBroadsideArcs = !world.showBroadsideArcs;
    syncUi();
  });
  $('btn-recenter-cam').addEventListener('click', () => {
    world.cameraRig.recenterOnShip();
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

  // Tab 2: Combat & Physical Damage States
  $('btn-fire-single').addEventListener('click', () => world.fireSelectedShip('single', true));
  $('btn-fire-broadside').addEventListener('click', () => world.fireSelectedShip('broadside', true));
  $('btn-water-splash').addEventListener('click', () => world.demoWaterSplash());
  $('btn-hit-hull').addEventListener('click', () => world.hitSelectedShip());

  const rngDamage = $<HTMLInputElement>('rng-damage');
  rngDamage.addEventListener('input', () => {
    void world.audio.unlock();
    const pct = Number(rngDamage.value);
    world.sim.setDirectHullDamage(world.getSelectedShip(), pct / 100);
    syncUi();
  });

  document.querySelectorAll<HTMLButtonElement>('.chip-btn[data-dmg]').forEach((chip) => {
    chip.addEventListener('click', () => {
      void world.audio.unlock();
      const pct = Number(chip.dataset.dmg);
      const s = world.getSelectedShip();
      if (pct === 0) world.sim.repairShipFull(s);
      else world.sim.setDirectHullDamage(s, pct / 100);
      syncUi();
    });
  });

  $('btn-capsize-ship').addEventListener('click', () => {
    void world.audio.unlock();
    const s = world.getSelectedShip();
    s.curr.roll = 1.48;
    world.sim.capsizeShip(s, 1);
    syncUi();
  });

  $('btn-snap-mast').addEventListener('click', () => {
    void world.audio.unlock();
    world.sim.snapShipMast(world.getSelectedShip());
    syncUi();
  });

  $('btn-sink-ship').addEventListener('click', () => {
    void world.audio.unlock();
    world.sim.startShipSinking(world.getSelectedShip());
    syncUi();
  });

  $('btn-repair-ship').addEventListener('click', () => {
    void world.audio.unlock();
    const s = world.getSelectedShip();
    world.sim.repairShipFull(s);
    world.audio.playWoodCreak(0.8, s.curr.x, s.curr.y);
    syncUi();
  });

  // Tab 3: 3D Gerstner Waves & Weather
  const seaBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.sea-btn[data-sea]'));
  const chkAutoSea = $<HTMLInputElement>('chk-auto-sea');

  for (const sb of seaBtns) {
    sb.addEventListener('click', () => {
      void world.audio.unlock();
      world.setSeaState(sb.dataset.sea as SeaStateId, true);
      chkAutoSea.checked = false;
      syncUi();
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
      syncUi();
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
    world.waves.setRawWaveIntensity(Number(rngWaves.value) / 100);
    world.env.autoSeaState = false;
    chkAutoSea.checked = false;
    $('val-waves').textContent = `${rngWaves.value}%`;
    syncUi();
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

  // Tab 4: Telemetry & CC0 Spatial Soundboard
  $('btn-clear-debris').addEventListener('click', () => world.sim.clearAllDebris());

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
      updateAudioBtns();
      const s = world.getSelectedShip();
      switch (btn.dataset.sfx) {
        case 'wood':
          world.audio.playWoodCreak(1.0, s.curr.x, s.curr.y);
          break;
        case 'sail':
          world.audio.playSailFlap(1.0, s.curr.x, s.curr.y);
          break;
        case 'cannon':
          world.audio.playCannonFire(s.curr.x, s.curr.y, 'round_shot', 1.0);
          break;
        case 'explosive':
          world.audio.playCannonFire(s.curr.x, s.curr.y, 'explosive_shot', 1.0);
          setTimeout(() => world.audio.playHullImpact(s.curr.x, s.curr.y, 'explosive_shot', 1.2), 380);
          break;
        case 'crash':
          world.audio.playCollisionCrash(s.curr.x, s.curr.y, 1.0);
          world.audio.playGroundingScrape(s.curr.x, s.curr.y, 0.9);
          break;
        case 'splash':
          world.audio.playWaterSplash(s.curr.x, s.curr.y, 1.1);
          break;
        case 'sink':
          world.audio.playFloodingAndSinking(s.curr.x, s.curr.y);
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

  function syncUi(): void {
    const s = world.getSelectedShip();
    const dmgPct = Math.round(s.hullDamage * 100);
    const sailPct = Math.round((1 - s.sailDamage) * 100);

    $('hud-ship-name').textContent = s.spec.vesselTitle;
    $('hud-hull-state').textContent = `Vỏ: ${100 - dmgPct}% • Buồm: ${sailPct}%`;
    $('hud-sea-state').textContent = SEA_STATE_LABELS[world.waves.seaState];

    camBtns.forEach((b) => b.classList.toggle('active', b.dataset.cam === world.cameraRig.mode));

    $('btn-toggle-aicombat').classList.toggle('active', world.sim.aiCombatEnabled);
    $('btn-toggle-aicombat').textContent = world.sim.aiCombatEnabled ? '⚔️ AI Chiến Đấu: BẬT' : '⚔️ AI Chiến Đấu: TẮT';

    $('btn-toggle-aipatrol').classList.toggle('active', world.sim.aiPatrolEnabled);
    $('btn-toggle-aipatrol').textContent = world.sim.aiPatrolEnabled ? '⛵ AI Cơ Động: BẬT' : '⚓ AI Neo Đậu';

    $('btn-toggle-arcs').classList.toggle('active', world.showBroadsideArcs);
    $('btn-toggle-arcs').textContent = world.showBroadsideArcs ? '📐 Góc Khai Hỏa: BẬT' : '📐 Góc Khai Hỏa: TẮT';

    rngCargo.value = String(Math.round(s.cargoLoad * 100));
    $('val-cargo-load').textContent = `${rngCargo.value}%`;

    rngDamage.value = String(dmgPct);
    $('val-damage').textContent = damageStatusText(dmgPct, s.isSinking, s.isCapsized, s.mastSnapped);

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

    renderAmmoBar();
    renderShipButtons();
    updateAudioBtns();
  }

  world.onStateChange = syncUi;
  syncUi();

  setInterval(() => {
    const s = world.getSelectedShip();
    const dmgPct = Math.round(s.hullDamage * 100);
    const sailPct = Math.round((1 - s.sailDamage) * 100);
    const rollDeg = Math.round((s.curr.roll * 180) / Math.PI);
    const pitchDeg = Math.round((s.curr.pitch * 180) / Math.PI);
    const st = world.stats;

    $('hud-fps-pill').textContent = `${Math.round(st.realFps)} FPS (1%L ${Math.round(st.onePercentLowFps)})`;
    $('hud-sea-state').textContent = world.waves.rogue.active
      ? '🌊 SÓNG KHỔNG LỒ!'
      : SEA_STATE_LABELS[world.waves.seaState];
    $('hud-pose-info').textContent = `Nghiêng: ${rollDeg}° • Mũi: ${pitchDeg >= 0 ? '+' : ''}${pitchDeg}°`;
    $('hud-hull-state').textContent = `Vỏ: ${100 - dmgPct}% • Buồm: ${sailPct}%`;

    const tag = $('hud-physics-tag');
    if (s.isCapsized) {
      tag.textContent = 'LẬT TÀU!';
      tag.classList.remove('hidden');
    } else if (s.isGrounded) {
      tag.textContent = 'MẮC CẠN (Thu/Lùi S)';
      tag.classList.remove('hidden');
    } else if (s.fireIntensity > 0.15) {
      tag.textContent = 'CHÁY BOONG!';
      tag.classList.remove('hidden');
    } else if (s.floodWater > 0.25) {
      tag.textContent = `NGẬP ${Math.round(s.floodWater * 100)}%`;
      tag.classList.remove('hidden');
    } else {
      tag.classList.add('hidden');
    }

    $('perf-readout').textContent =
      `FPS thực: ${st.realFps} • 1% Low: ${st.onePercentLowFps} • ${st.frameTimeMs} ms • ` +
      `DrawCalls: ${st.drawCalls} • Tris: ${st.triangles} • DPR: ${st.currentDpr} • RAM: ${st.heapMB} MB`;
  }, 300);
}

void bootstrap();
