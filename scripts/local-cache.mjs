// Only disposable files created by local-work.mjs belong here. Never infer
// ownership from a Cargo target path, a system temp path or a filename prefix.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const DAY = 86400000;
const GIB = 1024 ** 3;
const stamp = '.kurofufu-owned';
const marker = name => 'KuroFufu local cache v1: ' + name;
const bucket = /^(rust-(debug|release)|swift|(?:test|preview)-[a-f0-9-]{36})$/;
const protectedName = /^(?:\.git|bundle|(?:backup|rollback|signing)(?:[.-].*)?|.*\.(?:app|dmg|pkg|msi|appimage|deb|rpm|zip|tar\.gz|p12|pfx|pem|key|keystore|jks|mobileprovision)|.*setup.*\.exe)$/i;
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const mib = bytes => (bytes / 1024 ** 2).toFixed(1) + ' MiB';

function owned(dir) {
  const tag = path.join(dir, stamp);
  return stat(dir)?.isDirectory() && stat(tag)?.isFile()
    && fs.readFileSync(tag, 'utf8') === marker(path.basename(dir));
}

function ensure(dir) {
  if (!stat(dir)) {
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(path.join(dir, stamp), marker(path.basename(dir)), { flag: 'wx' });
  }
  if (!owned(dir)) throw new Error('Unmanaged cache path: ' + dir);
  return dir;
}

// Walk real directories only. Cargo sometimes hard-links the same object twice.
function inspect(dir) {
  const seen = new Set();
  let bytes = 0;
  let protectedFile = false;
  const device = fs.lstatSync(dir).dev;
  function walk(folder) {
    for (const name of fs.readdirSync(folder)) {
      const file = path.join(folder, name);
      const info = fs.lstatSync(file);
      if (protectedName.test(name) || info.dev !== device) {
        protectedFile = true;
      } else if (info.isDirectory()) {
        walk(file);
      } else if (info.isFile() && !seen.has(info.ino)) {
        if (info.nlink > 1) seen.add(info.ino);
        bytes += info.size;
      }
    }
  }
  walk(dir);
  return { bytes, protectedFile };
}

export function expired(entries, free, now, keep) {
  let rustSize = entries.filter(e => e.name.startsWith('rust-')).reduce((n, e) => n + e.bytes, 0);
  const remove = [];
  for (const item of [...entries].sort((a, b) => a.used - b.used)) {
    const { name, bytes, used, created, protectedFile } = item;
    if (protectedFile) continue;
    const idle = now - used;
    const rust = name.startsWith('rust-');
    // 5 GiB is a soft budget: a single hot release build can exceed it.
    // Rotate sustained oversize caches at most weekly, even with daily builds.
    const overBudget = rust && rustSize > 5 * GIB && (idle >= DAY || now - created >= 7 * DAY);
    const pressure = free < 30 * GIB && name !== keep && (rust || name === 'swift');
    const stale = !rust && idle >= 7 * DAY;
    if (!overBudget && !pressure && !stale) continue;
    remove.push(item);
    if (rust) rustSize -= bytes;
    free += bytes;
  }
  return remove;
}

// Publish a ticket before checking for competing work. New builds wait for
// an existing sweep, whereas a sweep skips immediately if ANY task is active.
function tickets(root, onlySweeps, ownTicket) {
  return fs.readdirSync(root).some(name => {
    const m = /^(work|sweep)-(\d+)-[a-f0-9-]{36}$/.exec(name);
    if (!m || (onlySweeps && m[1] !== 'sweep')) return false;
    if (name === ownTicket) return false;
    try { process.kill(Number(m[2]), 0); return true; }
    catch (err) {
      // Allow orphaned compilers time to exit after a killed wrapper.
      if (err.code !== 'ESRCH') return true;
      const file = path.join(root, name);
      const info = stat(file);
      if (!info) return false;
      if (!info.isFile() || (m[1] === 'work' && Date.now() - info.mtimeMs < DAY)) return true;
      fs.rmSync(file, { force: true });
      return false;
    }
  });
}

function acquire(root, kind) {
  const name = [kind, process.pid, randomUUID()].join('-');
  const file = path.join(root, name);
  fs.writeFileSync(file, '', { flag: 'wx' });
  return { name, unlock: () => fs.unlinkSync(file) };
}

function discard(dir) {
  if (!owned(path.dirname(dir)) || !bucket.test(path.basename(dir))
    || !owned(dir) || inspect(dir).protectedFile) {
    console.warn('[cache] Kept unverified or protected directory:', dir);
    return false;
  }
  fs.rmSync(dir, { recursive: true, maxRetries: 2 });
  return true;
}

export function sweep(root, mode = 'auto', keep) {
  if (!stat(root)) {
    if (mode !== 'auto') console.log('[cache] No managed caches.');
    return;
  }
  if (!owned(root)) throw new Error('Unmanaged cache path: ' + root);
  const { name: ticket, unlock } = acquire(root, 'sweep');
  try {
    if (tickets(root, false, ticket)) {
      if (mode !== 'auto') console.log('[cache] Busy, skipped.');
      return;
    }
    const entries = [];
    for (const name of fs.readdirSync(root)) {
      const dir = path.join(root, name);
      if (!bucket.test(name) || !owned(dir)) continue;
      const tag = fs.lstatSync(path.join(dir, stamp));
      entries.push({ name, ...inspect(dir), used: tag.mtimeMs, created: tag.birthtimeMs || tag.ctimeMs });
    }
    if (!entries.length && mode !== 'auto') console.log('[cache] No managed caches.');
    const disk = fs.statfsSync(root);
    const free = disk.bavail * disk.bsize;
    const candidates = expired(entries, free, Date.now(), keep);
    for (const item of entries) {
      const selected = !item.protectedFile && (mode === 'all' || mode === 'dry-run' || candidates.includes(item));
      if (mode === 'status' || mode === 'dry-run') {
        console.log('[cache]', item.name, mib(item.bytes), item.protectedFile ? 'protected' : selected ? 'eligible' : 'keep');
      } else if (selected && discard(path.join(root, item.name))) {
        console.log('[cache] Removed', item.name, mib(item.bytes));
      }
    }
  } finally { unlock(); }
}

export function maintain(root, keep) {
  try { sweep(root, 'auto', keep); }
  catch (err) { console.warn('[cache] Cleanup skipped:', err.message); }
}

export async function start(root, kind, scratch) {
  ensure(root);
  const { unlock } = acquire(root, 'work');
  try {
    for (let i = 0; tickets(root, true); i++) {
      if (i >= 100) throw new Error('Cache sweep still active');
      await delay(50);
    }
    if (kind && !['swift', 'rust-debug', 'rust-release'].includes(kind)) throw new Error('Invalid cache kind');
    if (scratch && !['preview', 'test'].includes(scratch)) throw new Error('Invalid scratch kind');
    const dir = kind && ensure(path.join(root, kind));
    const temp = scratch && ensure(path.join(root, scratch + '-' + randomUUID()));
    return {
      dir, temp,
      finish(success) {
        try {
          if (dir && owned(root) && owned(dir)) {
            const now = new Date();
            fs.utimesSync(path.join(dir, stamp), now, now);
          }
          if (temp && (success || scratch === 'test')) discard(temp);
          else if (temp) console.warn('[cache] Preview not confirmed, kept:', temp);
        } finally { unlock(); }
      },
    };
  } catch (err) { unlock(); throw err; }
}
