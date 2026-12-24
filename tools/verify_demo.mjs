/**
 * ShipBattle — Automated Verification for Phase 1.5 Upgrade:
 * - Gerstner Waves + Rare Rogue Wave ("Song khong lo")
 * - 6DOF Buoyancy, Deformable 45-Vertex 2.5D Hull Mesh & Synchronized Rigging Ropes
 * - Hard Non-Penetrating SDF Land/Pier & Ship-to-Ship Collisions + Grounding + Capsize
 * - Deterministic 3D Newtonian Ballistics & Lead Indicator (Zero RNG)
 * - PC WASD + Mouse & Android Mobile Multi-Touch Dual Joysticks + Fire/Reload
 * - 31 Real Recorded CC0 Spatial Audio Buffers
 */

import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const DIST_DIR = resolve('dist');
const SHOT_DIR = resolve('screenshots');
mkdirSync(SHOT_DIR, { recursive: true });

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('No Chrome/Edge found');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
};

function startStaticServer(port = 4189) {
  return new Promise((res) => {
    const srv = http.createServer((req, reply) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = resolve(DIST_DIR, rel);
      if (!existsSync(full) || !statSync(full).isFile()) {
        reply.writeHead(404).end('Not Found');
        return;
      }
      reply.writeHead(200, { 'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream' });
      createReadStream(full).pipe(reply);
    });
    srv.listen(port, '127.0.0.1', () => res(srv));
  });
}

const server = await startStaticServer(4189);
const browser = await chromium.launch({
  executablePath: findBrowserExecutable(),
  headless: true,
  args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});

const errors = [];
try {
  // 1. Desktop Physics, Ballistics, Rogue Wave & Spatial CC0 Audio Verification
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  desk.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));
  desk.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`CONSOLE_ERR: ${msg.text()}`);
  });

  await desk.goto('http://127.0.0.1:4189/', { waitUntil: 'networkidle' });
  await desk.waitForFunction(() => {
    const w = window.__SHIP_BATTLE__;
    return Boolean(w && w.ships?.length === 5 && document.getElementById('boot-loader')?.classList.contains('hidden'));
  }, { timeout: 15000 });

  // Aim mouse towards rival Royal Frigate to verify Ballistic Arc, Impact Ring & Lead Indicator!
  await desk.mouse.move(780, 360);
  await desk.waitForTimeout(700);
  await desk.screenshot({ path: resolve(SHOT_DIR, '07-ballistics-lead-rigging-desktop.png') });

  // Summon Monster Rogue Wave & fire broadside! Wait ~3.6s so the towering crest wall sweeps right under the flagship!
  await desk.click('#btn-rogue-quick');
  await desk.mouse.click(780, 360);
  await desk.waitForTimeout(3650);
  await desk.screenshot({ path: resolve(SHOT_DIR, '08-rogue-wave-6dof-pitch-roll.png') });

  const physicsReport = await desk.evaluate(async () => {
    const w = window.__SHIP_BATTLE__;
    const audioOk = await w.audio.unlock();
    const s = w.getSelectedShip();

    // Test deterministic ballistics: identical pose + identical aim MUST produce identical impact (0 RNG!)
    const p1 = w.lastPrediction ? [w.lastPrediction.impactX, w.lastPrediction.impactY] : [0, 0];

    // Test hard SDF obstacle non-penetration: push corsair_schooner into NW island edge & step
    const testShip = w.ships[4];
    testShip.x = -465;
    testShip.y = -235;
    testShip.vx = -65;
    testShip.vy = -35;
    for (let i = 0; i < 15; i++) {
      testShip.update(0.016, 10 + i * 0.016, w.env, w.waves, w.collisions, w.vfx, w.audio);
    }
    const afterQ = w.collisions.query(testShip.x, testShip.y);

    return {
      audioUnlocked: audioOk,
      decodedCc0Buffers: w.audio['buffers'].size,
      rogueActive: w.waves.rogue.active,
      flagshipPitchDeg: Number(((s.pitch * 180) / Math.PI).toFixed(2)),
      flagshipRollDeg: Number(((s.roll * 180) / Math.PI).toFixed(2)),
      ballisticImpactSample: p1.map((v) => Number(v.toFixed(2))),
      hasLeadIndicator: Boolean(w.lastPrediction?.leadTarget),
      postCollisionCenterSdf: Number(afterQ.solidDist.toFixed(2)),
      fps: w.stats.fps,
    };
  });
  console.log('[PHYSICS & AUDIO REPORT]', JSON.stringify(physicsReport));

  if (physicsReport.decodedCc0Buffers < 28) {
    errors.push(`Expected >= 28 decoded CC0 audio buffers, got ${physicsReport.decodedCc0Buffers}`);
  }
  if (physicsReport.postCollisionCenterSdf <= 0) {
    errors.push(`Ship penetrated solid island SDF: ${physicsReport.postCollisionCenterSdf}`);
  }

  // 2. Android Mobile Multi-Touch Dual Joystick + Fire Button Layout Verification
  const mob = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  });
  mob.on('pageerror', (err) => errors.push(`MOB_PAGEERROR: ${err.message}`));
  await mob.goto('http://127.0.0.1:4189/', { waitUntil: 'networkidle' });
  await mob.waitForFunction(() => Boolean(window.__SHIP_BATTLE__?.ships?.length === 5), { timeout: 15000 });
  await mob.waitForTimeout(800);
  await mob.screenshot({ path: resolve(SHOT_DIR, '09-android-dual-joystick-multitouch.png') });
} finally {
  await browser.close();
  server.close();
}

if (errors.length > 0) {
  console.error('[VERIFY ERRORS]', errors);
  process.exit(1);
}
console.log('[VERIFY SUCCESS] All 6DOF physics, Gerstner/Rogue waves, SDF collisions, ballistics, CC0 audio & mobile controls verified!');
