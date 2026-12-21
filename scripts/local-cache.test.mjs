import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { expired, start, sweep } from './local-cache.mjs';

const GiB = 1024 ** 3;
const day = 86400000;
const now = Date.now();
const entry = (name, size, idle, age = idle) => ({
  name, bytes: size * GiB, used: now - idle * day, created: now - age * day,
});
const plan = (entries, free = 40, keep) => expired(entries, free * GiB, now, keep).map(e => e.name);

test('5 GiB soft limit preserves warm builds and evicts old profiles first', () => {
  const release = entry('rust-release', 4, 0);
  const debug = entry('rust-debug', 3, 1);
  assert.deepEqual(plan([release, debug]), ['rust-debug']);
  assert.deepEqual(plan([release, entry('rust-debug', 1, 3)]), []);
  assert.deepEqual(plan([entry('rust-release', 7, 0, 6)]), []);
  assert.deepEqual(plan([entry('rust-release', 7, 0, 7)]), ['rust-release']);
});

test('low space reclaims only idle alternatives until the volume has 30 GiB', () => {
  const caches = [entry('swift', 1, 0.2), entry('rust-release', 1, 0.5), entry('rust-debug', 2, 0)];
  assert.deepEqual(plan(caches, 30), []);
  assert.deepEqual(plan(caches, 29), ['rust-release']);
  assert.deepEqual(plan(caches, 20, 'rust-release'), ['swift', 'rust-debug']);
  assert.deepEqual(plan([entry('swift', 1, 7)]), ['swift']);
  assert.deepEqual(plan([entry('swift', 1, 6)]), []);
});

function fixture(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'kurofufu-cache-test-'));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const scripts = path.join(project, 'scripts');
  fs.mkdirSync(scripts);
  for (const file of ['local-cache.mjs', 'local-work.mjs']) {
    fs.copyFileSync(new URL(file, import.meta.url), path.join(scripts, file));
  }
  const root = path.join(project, '.kurofufu-cache');
  function cli(args, env = {}) {
    return spawnSync(process.execPath, ['scripts/local-work.mjs', ...args], {
      cwd: project, encoding: 'utf8', env: { ...process.env, CI: '', ...env },
    });
  }
  return { project, root, cli };
}

test('a concurrent cleanup cannot evict a running task, and status is non-destructive', async t => {
  const { root, cli } = fixture(t);
  const first = await start(root, 'rust-debug', 'test');
  const second = await start(root, 'rust-debug', 'test');
  assert.notEqual(first.temp, second.temp);
  first.finish(true);
  assert.equal(fs.existsSync(first.temp), false);
  assert.match(cli(['clean']).stdout, /Busy/);
  assert.ok(fs.existsSync(second.dir));
  assert.ok(fs.existsSync(second.temp));
  second.finish(false);
  assert.equal(fs.existsSync(second.temp), false);
  assert.match(cli(['status']).stdout, /rust-debug/);
  assert.ok(fs.existsSync(second.dir));
  assert.equal(cli(['clean']).status, 0);
  assert.equal(fs.existsSync(second.dir), false);
});

test('unmarked caches, symlinked directories, bundles and credentials survive cleanup', async t => {
  const { project, root } = fixture(t);
  const job = await start(root, 'rust-debug');
  job.finish(true);
  const other = path.join(project, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'sentinel'), 'keep');
  fs.symlinkSync(other, path.join(root, 'swift'), 'junction');
  fs.symlinkSync(other, path.join(job.dir, 'link'), 'junction');
  const plain = path.join(root, 'rust-release');
  fs.mkdirSync(plain);
  await assert.rejects(start(root, 'swift'), /Unmanaged/);
  await assert.rejects(start(root, 'rust-release'), /Unmanaged/);
  for (const name of ['bundle', 'release.dmg', 'backup.app', 'identity.p12', 'signing.key']) {
    const file = path.join(job.dir, name);
    fs.writeFileSync(file, 'protected');
    sweep(root, 'all');
    assert.ok(fs.existsSync(file));
    fs.unlinkSync(file);
  }
  sweep(root, 'all');
  assert.ok(fs.existsSync(plain));
  assert.ok(fs.existsSync(path.join(other, 'sentinel')));
  assert.ok(fs.lstatSync(path.join(root, 'swift')).isSymbolicLink());
});

test('export must succeed and write a new nonempty file before frames are removed', t => {
  const { project, root, cli } = fixture(t);
  const output = path.join(project, 'final preview.gif');
  fs.writeFileSync(output, 'previous');
  const run = body => cli(['preview', output, process.execPath, '-e', `
    const fs=require('fs'), env=process.env;
    fs.writeFileSync(env.KUROFUFU_TMP+'/001.png','frame');
    console.log(env.KUROFUFU_TMP);
    ${body}
  `]);
  for (const [body, status] of [['process.exit(9)', 9], ['', 1], ["fs.writeFileSync(env.KUROFUFU_PREVIEW_OUTPUT,'')", 1]]) {
    const r = run(body);
    assert.equal(r.status, status);
    const temp = r.stdout.trim().split('\n').at(-1);
    assert.ok(fs.existsSync(path.join(temp, '001.png')));
    const old = new Date(now - 8 * day);
    fs.utimesSync(path.join(temp, '.kurofufu-owned'), old, old);
    sweep(root);
    assert.equal(fs.existsSync(temp), false);
  }
  const ok = run("fs.writeFileSync(env.KUROFUFU_PREVIEW_OUTPUT,'done')");
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(fs.existsSync(ok.stdout.trim().split('\n').at(-1)), false);
  assert.equal(fs.readFileSync(output, 'utf8'), 'done');
  assert.notEqual(cli(['preview', path.join(root, 'bad.gif'), process.execPath, '-v']).status, 0);
});

test('preserve external target, explicit build-dir and CI environment', {skip: process.platform === 'win32'}, t => {
  const { project, root, cli } = fixture(t);
  const binary = path.join(project, 'cargo');
  fs.writeFileSync(binary, '#!/bin/sh\nprintf "%s|%s" "$CARGO_TARGET_DIR" "$CARGO_BUILD_BUILD_DIR"\n', {mode:0o755});
  const env = {PATH: project + path.delimiter + process.env.PATH, CARGO_TARGET_DIR: 'outside', CARGO_BUILD_BUILD_DIR: ''};
  const ci = cli(['rust'], {...env, CI:'true'});
  assert.equal(ci.stdout,'outside|');
  assert.equal(fs.existsSync(root), false);
  assert.match(cli(['rust'], {...env, CARGO_BUILD_BUILD_DIR:'custom'}).stdout, /outside\|custom/);
  assert.ok(cli(['rust'], env).stdout.includes('outside|' + path.join(fs.realpathSync(root), 'rust-debug')));
});

test('dry-run, invalid flags and unrelated paths never purge caches', async t => {
  const { project, root, cli } = fixture(t);
  const job = await start(root, 'swift');
  job.finish(true);
  const example = path.join(job.dir, 'module.pcm');
  fs.writeFileSync(example, 'module');
  assert.match(cli(['clean', '--dry-run']).stdout, /swift.*eligible/);
  assert.match(cli(['clean'], { npm_config_dry_run: 'true' }).stdout, /swift.*eligible/);
  assert.notEqual(cli(['clean', '--unexpected']).status, 0);
  assert.equal(fs.readFileSync(example, 'utf8'), 'module');
  const link = path.join(project, 'alias');
  fs.symlinkSync(job.dir, link, 'junction');
  const bad = cli(['preview', path.join(link, 'result.gif'), process.execPath, '-v']);
  assert.match(bad.stderr, /outside the cache/);
  const old = new Date(now - 8 * day);
  fs.utimesSync(path.join(job.dir, '.kurofufu-owned'), old, old);
  assert.equal(cli(['sweep']).status, 0);
  assert.equal(fs.existsSync(job.dir), false);
});

test('custom tests pass arguments literally, preserve failure and remove disposable data', t => {
  const { project, cli } = fixture(t);
  const record = path.join(project, 'tmp-record');
  const child = cli(['test', process.execPath, '-e', `
    const fs=require('fs');
    const tmp=process.env.KUROFUFU_TMP;
    fs.writeFileSync(process.argv[1], tmp);
    fs.writeFileSync(tmp+'/sample.jsonl',process.argv[2]);
    if (process.argv[2]==='spaces & symbols') process.exit(7)
  `, record, 'spaces & symbols']);
  assert.equal(child.status, 7, child.stderr);
  const temp = fs.readFileSync(record, 'utf8');
  assert.ok(temp.includes('.kurofufu-cache'));
  assert.equal(fs.existsSync(temp), false);
});

test('an interrupted wrapper protects its compiler for a day and cannot block cleanup forever', async t => {
  const { root } = fixture(t);
  const job = await start(root, 'rust-debug');
  job.finish(true);
  const stopped = spawnSync(process.execPath, ['-p', 'process.pid'], {encoding:'utf8'});
  const ticket = path.join(root, 'work-' + stopped.stdout.trim() + '-12345678-1234-1234-1234-123456789abc');
  fs.writeFileSync(ticket, '');
  sweep(root, 'all');
  assert.ok(fs.existsSync(job.dir));
  const old = new Date(now - 2 * day);
  fs.utimesSync(ticket, old, old);
  sweep(root, 'all');
  assert.equal(fs.existsSync(job.dir), false);
  assert.equal(fs.existsSync(ticket), false);
});
