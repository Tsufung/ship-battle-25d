/**
 * ShipBattle — Honest Real-Time Hardware/Headless Benchmark Harness
 * Measures TRUE unclamped wall-clock `performance.now()` frame deltas (never clamped `dt`!):
 * - Real Average FPS, 1% Low FPS (99th percentile worst frame time), Median & P99 Frame Time (ms)
 * - Exact WebGL2 `drawElements` + `drawArrays` Draw Calls per frame (via WebGL2 prototype hook)
 * - JS Heap Memory (`performance.memory.usedJSHeapSize` in MB) & memory growth drift
 * - Input-to-Render Latency (ms from `keydown` dispatch to next `requestAnimationFrame` paint)
 *
 * Tests both Desktop (1440x900) and Samsung Note10+ viewport (412x869 @ DPR 2.625 -> 1080x2280).
 */

import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const targetDir = resolve(process.argv[2] || 'backups/pixijs-v0.2.0-dist');
const label = process.argv[3] || 'pixijs-v0.2.0';
const port = Number(process.argv[4] || 4191);

function findBrowser() {
  for (const p of [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ]) {
    if (existsSync(p)) return p;
  }
  throw new Error('No Chromium browser found');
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

const server = await new Promise((res) => {
  const srv = http.createServer((req, reply) => {
    const u = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = u === '/' ? 'index.html' : u.replace(/^\/+/, '');
    const full = resolve(targetDir, rel);
    if (!existsSync(full) || !statSync(full).isFile()) {
      reply.writeHead(404).end('Not Found');
      return;
    }
    reply.writeHead(200, { 'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream' });
    createReadStream(full).pipe(reply);
  });
  srv.listen(port, '127.0.0.1', () => res(srv));
});

const browser = await chromium.launch({
  executablePath: findBrowser(),
  headless: true,
  args: ['--use-gl=angle', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-precise-memory-info'],
});

async function runProfile(profileName, viewport, dpr, isMobile) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: dpr, isMobile, hasTouch: isMobile });
  const page = await context.newPage();

  // Hook WebGL1 & WebGL2 draw calls BEFORE any script runs!
  await page.addInitScript(() => {
    window.__BENCH_DRAW_CALLS_FRAME__ = 0;
    window.__BENCH_TOTAL_TRIS_FRAME__ = 0;
    const hookProto = (proto) => {
      if (!proto || proto.__hookedBench) return;
      proto.__hookedBench = true;
      const origDE = proto.drawElements;
      const origDA = proto.drawArrays;
      const origDEI = proto.drawElementsInstanced;
      const origDAI = proto.drawArraysInstanced;
      if (origDE) {
        proto.drawElements = function (mode, count, ...rest) {
          window.__BENCH_DRAW_CALLS_FRAME__++;
          if (mode === 4) window.__BENCH_TOTAL_TRIS_FRAME__ += count / 3;
          return origDE.call(this, mode, count, ...rest);
        };
      }
      if (origDA) {
        proto.drawArrays = function (mode, first, count) {
          window.__BENCH_DRAW_CALLS_FRAME__++;
          if (mode === 4) window.__BENCH_TOTAL_TRIS_FRAME__ += count / 3;
          return origDA.call(this, mode, first, count);
        };
      }
      if (origDEI) {
        proto.drawElementsInstanced = function (mode, count, type, offset, primcount) {
          window.__BENCH_DRAW_CALLS_FRAME__++;
          if (mode === 4) window.__BENCH_TOTAL_TRIS_FRAME__ += (count / 3) * primcount;
          return origDEI.call(this, mode, count, type, offset, primcount);
        };
      }
      if (origDAI) {
        proto.drawArraysInstanced = function (mode, first, count, primcount) {
          window.__BENCH_DRAW_CALLS_FRAME__++;
          if (mode === 4) window.__BENCH_TOTAL_TRIS_FRAME__ += (count / 3) * primcount;
          return origDAI.call(this, mode, first, count, primcount);
        };
      }
    };
    hookProto(window.WebGLRenderingContext?.prototype);
    hookProto(window.WebGL2RenderingContext?.prototype);
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.getElementById('boot-loader')?.classList.contains('hidden'),
    { timeout: 20000 }
  );
  await page.waitForTimeout(800);

  // Trigger identical combat + rough storm + rogue wave workload!
  await page.evaluate(() => {
    const w = window.__SHIP_BATTLE__;
    if (!w) return;
    if (typeof w.applyWeatherPreset === 'function') w.applyWeatherPreset('heavy_storm');
    if (typeof w.summonRogueWave === 'function') w.summonRogueWave();
    if (typeof w.fireSelectedShip === 'function') w.fireSelectedShip('broadside', true);
  });

  // Measure real unclamped frame times over 4.5 seconds + input-to-paint latency
  const metrics = await page.evaluate(async () => {
    const frameDeltas = [];
    const drawCallSamples = [];
    const triSamples = [];

    const memStartMB = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : null;

    // Input latency probe: dispatch KeyD and measure ms until next rAF completes
    const inputLatencies = [];
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', key: 'd' }));
      await new Promise((r) => requestAnimationFrame(() => r()));
      inputLatencies.push(performance.now() - t0);
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyD', key: 'd' }));
    }

    await new Promise((resolveDone) => {
      let last = performance.now();
      const start = last;
      window.__BENCH_DRAW_CALLS_FRAME__ = 0;
      window.__BENCH_TOTAL_TRIS_FRAME__ = 0;

      function loop(now) {
        const dtMs = now - last;
        last = now;
        frameDeltas.push(dtMs);
        drawCallSamples.push(window.__BENCH_DRAW_CALLS_FRAME__);
        triSamples.push(Math.round(window.__BENCH_TOTAL_TRIS_FRAME__));
        window.__BENCH_DRAW_CALLS_FRAME__ = 0;
        window.__BENCH_TOTAL_TRIS_FRAME__ = 0;

        if (now - start < 4500) {
          requestAnimationFrame(loop);
        } else {
          resolveDone();
        }
      }
      requestAnimationFrame((t) => {
        last = t;
        window.__BENCH_DRAW_CALLS_FRAME__ = 0;
        window.__BENCH_TOTAL_TRIS_FRAME__ = 0;
        requestAnimationFrame(loop);
      });
    });

    const memEndMB = performance.memory ? performance.memory.usedJSHeapSize / (1024 * 1024) : null;
    const sorted = [...frameDeltas].sort((a, b) => a - b);
    const totalMs = frameDeltas.reduce((a, b) => a + b, 0);
    const avgFrameMs = totalMs / frameDeltas.length;
    const realAvgFps = 1000 / avgFrameMs;
    const p99FrameMs = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
    const onePercentLowFps = 1000 / p99FrameMs;
    const medianFrameMs = sorted[Math.floor(sorted.length * 0.5)];
    const avgDrawCalls = drawCallSamples.reduce((a, b) => a + b, 0) / Math.max(1, drawCallSamples.length);
    const avgTris = triSamples.reduce((a, b) => a + b, 0) / Math.max(1, triSamples.length);
    const avgInputLatencyMs = inputLatencies.reduce((a, b) => a + b, 0) / inputLatencies.length;

    return {
      framesSampled: frameDeltas.length,
      realAvgFps: Number(realAvgFps.toFixed(1)),
      onePercentLowFps: Number(onePercentLowFps.toFixed(1)),
      avgFrameMs: Number(avgFrameMs.toFixed(2)),
      medianFrameMs: Number(medianFrameMs.toFixed(2)),
      p99FrameMs: Number(p99FrameMs.toFixed(2)),
      avgDrawCalls: Number(avgDrawCalls.toFixed(1)),
      avgTriangles: Math.round(avgTris),
      avgInputLatencyMs: Number(avgInputLatencyMs.toFixed(2)),
      heapStartMB: memStartMB ? Number(memStartMB.toFixed(1)) : null,
      heapEndMB: memEndMB ? Number(memEndMB.toFixed(1)) : null,
    };
  });

  await context.close();
  return { profile: profileName, viewport, dpr, ...metrics };
}

const results = [];
try {
  results.push(await runProfile('Desktop_1440x900', { width: 1440, height: 900 }, 1, false));
  results.push(await runProfile('Samsung_Note10Plus_1080x2280', { width: 412, height: 869 }, 2.625, true));
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}

mkdirSync(resolve('benchmarks'), { recursive: true });
const outFile = resolve('benchmarks', `${label}.json`);
writeFileSync(outFile, JSON.stringify({ engine: label, timestamp: new Date().toISOString(), results }, null, 2));
console.log(JSON.stringify({ engine: label, results }, null, 2));
process.exit(0);
