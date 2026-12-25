import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const projectDir = resolve(fileURLToPath(new URL('.', import.meta.url)));
const threeDist = resolve(projectDir, 'dist');
const pixiBackupDist = resolve(projectDir, 'backups', 'pixijs-v0.2.0-dist');
const port = Number(process.env.PORT || 4175);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method || '')) {
    res.writeHead(405).end('Method Not Allowed');
    return;
  }
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('Bad Request');
    return;
  }

  // Side-by-side route `/pixijs-v020/` preserves original PixiJS v0.2.0 untouched for direct comparison!
  let baseDir = threeDist;
  let relPath = pathname;
  if (pathname === '/pixijs-v020') {
    res.writeHead(302, { Location: '/pixijs-v020/' }).end();
    return;
  }
  if (pathname.startsWith('/pixijs-v020/')) {
    baseDir = pixiBackupDist;
    relPath = pathname.slice('/pixijs-v020'.length);
  }

  const rel = relPath === '/' ? 'index.html' : relPath.replace(/^\/+/, '');
  const target = resolve(baseDir, rel);
  const relCheck = relative(baseDir, target);
  if (relCheck === '..' || relCheck.startsWith(`..${sep}`) || isAbsolute(relCheck)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  if (!existsSync(target) || !statSync(target).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
    return;
  }

  const ext = extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });

  if (req.method === 'HEAD') res.end();
  else createReadStream(target).pipe(res);
});

server.listen(port, '0.0.0.0', () => {
  const nets = os.networkInterfaces();
  const lanIps = [];
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) lanIps.push(net.address);
    }
  }
  console.log(`ShipBattle Three.js WebGL2 (v0.3.0) + PixiJS Backup Server listening on:`);
  console.log(`  Three.js (PC):      http://localhost:${port}/`);
  console.log(`  PixiJS Backup (PC): http://localhost:${port}/pixijs-v020/`);
  for (const ip of lanIps) {
    console.log(`  Three.js (Mobile):  http://${ip}:${port}/`);
    console.log(`  PixiJS (Mobile):    http://${ip}:${port}/pixijs-v020/`);
  }
});
