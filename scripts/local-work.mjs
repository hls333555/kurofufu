// Local-only lifecycle for Tauri, Playwright, Rust tests and preview exporters.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { maintain, start, sweep } from './local-cache.mjs';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../.kurofufu-cache', import.meta.url));
const [task, ...args] = process.argv.slice(2);
const env = { ...process.env };

function run(cmd, argv) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, { env, stdio: 'inherit' });
    const forward = signal => child.kill(signal);
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, forward);
    child.on('error', reject);
    child.on('close', (code, signal) => {
      for (const name of ['SIGINT', 'SIGTERM']) process.off(name, forward);
      resolve(code ?? (signal === 'SIGINT' ? 130 : 1));
    });
  });
}

function outputStamp(file) {
  // Resolve existing ancestors as the output directory may itself be a symlink.
  let parent = path.dirname(file);
  while (!fs.existsSync(parent) && path.dirname(parent) !== parent) parent = path.dirname(parent);
  const real = path.resolve(fs.realpathSync(parent), path.relative(parent, file));
  if ([file, real].some(p => p === root || p.startsWith(root + path.sep))) {
    throw new Error('Export outside the cache');
  }
  const info = fs.lstatSync(file, { throwIfNoEntry: false, bigint: true });
  return info?.isFile() && info.size > 0n ? [info.ino, info.size, info.mtimeNs].join(':') : null;
}

async function main() {
  if (task === 'sweep') {
    if (!env.CI) maintain(root);
    return 0;
  }
  if (task === 'status' || task === 'clean') {
    if (args.length && !(args.length === 1 && args[0] === '--dry-run')) {
      throw new Error('Only --dry-run is supported');
    }
    // npm can consume --dry-run itself when the argument separator is omitted.
    const dryRun = args.includes('--dry-run') || env.npm_config_dry_run === 'true';
    sweep(root, task === 'status' ? 'status' : dryRun ? 'dry-run' : 'all');
    return 0;
  }
  let kind, scratch, cmd, argv, output, before;
  if (task === 'tauri') {
    cmd = process.execPath;
    argv = [require.resolve('@tauri-apps/cli/tauri.js'), ...args];
    if (!['build', 'dev'].includes(args[0])) return run(cmd, argv);
    kind = args[0] === 'dev' || args.includes('--debug') ? 'rust-debug' : 'rust-release';
  } else if (task === 'rust') {
    kind = args.includes('--release') ? 'rust-release' : 'rust-debug';
    scratch = 'test';
    cmd = 'cargo';
    argv = ['test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', ...args];
  } else if (task === 'frontend') {
    scratch = 'test';
    cmd = process.execPath;
    argv = [require.resolve('@playwright/test/cli'), 'test', ...args];
  } else if (task === 'test') {
    if (!args.length) throw new Error('Usage: npm run test:local -- COMMAND [ARGS...]');
    scratch = 'test';
    [cmd, ...argv] = args;
  } else if (task === 'preview') {
    if (args.length < 2) throw new Error('Usage: npm run preview:render -- OUTPUT COMMAND [ARGS...]');
    output = path.resolve(args[0]);
    before = outputStamp(output);
    kind = 'swift';
    scratch = 'preview';
    cmd = args[1];
    argv = args.slice(2);
  } else {
    throw new Error('Unknown local task');
  }

  // Hosted builds keep their own CI caches. Never manage a caller's build directory.
  if (env.CI && !output && task !== 'test') return run(cmd, argv);
  if (kind?.startsWith('rust-') && env.CARGO_BUILD_BUILD_DIR) kind = undefined;
  maintain(root, kind);
  let job;
  try {
    job = await start(root, kind, scratch);
  } catch (err) {
    if (output || task === 'test') throw err;
    console.warn('[cache] Running without local cache management:', err.message);
    return run(cmd, argv);
  }
  let done = false;
  try {
    if (kind?.startsWith('rust-')) env.CARGO_BUILD_BUILD_DIR = job.dir;
    if (job.temp) {
      env.TMPDIR = env.TEMP = env.TMP = job.temp;
      env.KUROFUFU_TMP = job.temp;
    }
    if (output) {
      env.KUROFUFU_PREVIEW_OUTPUT = output;
      env.SWIFT_MODULECACHE_PATH = job.dir;
      env.CLANG_MODULE_CACHE_PATH = job.dir;
    }
    const code = await run(cmd, argv);
    if (code !== 0) return code;
    if (output) {
      const after = outputStamp(output);
      if (!after || after === before) throw new Error('Preview output missing, empty or unchanged');
    }
    done = true;
    return 0;
  } finally {
    try { job.finish(done); } catch (err) { console.warn('[cache]', err.message); }
    maintain(root, kind);
  }
}

try { process.exitCode = await main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
