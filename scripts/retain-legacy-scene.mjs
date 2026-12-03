// Record the old build before replacing it; restore its immutable URLs after building.
import assert from 'node:assert/strict';
import {createHash, hash, randomUUID} from 'node:crypto';
import {link, lstat, mkdir, open, readFile, readdir, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import history from './legacy-scene/history.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifests = join(root, 'scripts/legacy-scene');
export const releaseCache = join(root, 'stage-releases.local');
export const receiptName = 'stage-release.local';
export const pagesProject = 'mmd-xr-stage';
export const productionOrigin = `https://${pagesProject}.pages.dev`;
const isBundled = path => path.startsWith('assets/') || path.startsWith('labs/cloth/assets/');
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function fixedOrigin(id) {
  assert(typeof id === 'string' && /^[a-f0-9]{8}$/.test(id), `Expected a fixed 8-hex Pages deployment ID, got: ${id}`);
  return `https://${id}.${pagesProject}.pages.dev`;
}

function checkPath(path) {
  // Only the two builds' content-addressed trees are ours. Fail on new naming
  // conventions instead of silently dropping an asset or restoring a stable URL.
  assert(typeof path === 'string' && isBundled(path) &&
    path.split('/').every(part => part && !/[\\:\u0000-\u001f]|[. ]$/.test(part)) &&
    /-[\w-]{8}\.[\w.]+$/.test(path) && !/\.html?$/i.test(path), `Expected an immutable build asset: ${path}`);
}

function checkSource({revision, dist}) {
  assert(typeof revision === 'string' && /^[a-f0-9]{40}$/.test(revision) &&
    Number.isSafeInteger(dist?.files) && dist.files > 0 && isDigest(dist.sha256), 'Invalid release revision or dist receipt');
}

// Keep the original digest format: the full tree includes both entries,
// stable public files and the restored legacy bridge.
export async function inspectDist(directory) {
  assert((await lstat(directory)).isDirectory(), `Expected a real dist directory: ${directory}`);
  const digest = createHash('sha256');
  const names = [];
  async function walk(prefix) {
    for (const entry of await readdir(join(directory, prefix), {withFileTypes: true})) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) await walk(name + '/');
      else {
        assert(entry.isFile(), `Unsupported dist entry: ${name}`);
        names.push(name);
      }
    }
  }
  await walk('');
  for (const path of ['index.html', 'labs/cloth/index.html']) {
    assert(names.includes(path), `Incomplete dist: missing ${path}`);
  }
  const hashes = new Map();
  for (const name of names.sort()) {
    const sha256 = hash('sha256', await readFile(join(directory, name)));
    hashes.set(name, sha256);
    digest.update(`${name}\0${sha256}\n`);
  }
  return {dist: {files: names.length, sha256: digest.digest('hex')}, hashes};
}

export async function readReceipt(path) {
  const receipt = JSON.parse(await readFile(path, 'utf8'));
  checkSource(receipt);
  if (receipt.deploymentId !== undefined) fixedOrigin(receipt.deploymentId);
  return receipt;
}

export async function writeReceipt(path, receipt) {
  const temp = `${path}.${randomUUID()}.local`;
  try {
    await writeFile(temp, JSON.stringify(receipt, null, 2) + '\n', {flag: 'wx'});
    await rename(temp, path);
  } finally {
    await rm(temp, {force: true});
  }
}

export async function inspectRelease(distDir, receipt) {
  const {dist, hashes} = await inspectDist(distDir);
  assert.deepEqual(dist, receipt.dist, `Release receipt does not match ${distDir}`);
  return {receipt, hashes};
}

async function readIfPresent(path) {
  try { return await readFile(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export async function loadRecords(directory = manifests) {
  const records = new Map();
  const sources = new Map();
  function register(record) {
    const {deployment, path, sha256} = record;
    fixedOrigin(deployment);
    checkPath(path);
    assert(isDigest(sha256), `Invalid digest for ${path}`);
    assert(!records.has(path), `Duplicate legacy path: ${path}`);
    records.set(path, record);
  }
  history.forEach(register);
  for (const name of (await readdir(directory)).sort()) {
    if (!name.endsWith('.json')) continue;
    const deployment = name.slice(0, -5);
    fixedOrigin(deployment);
    const source = JSON.parse(await readFile(join(directory, name), 'utf8'));
    checkSource(source);
    assert(source.assets && typeof source.assets === 'object' && !Array.isArray(source.assets), `Invalid assets in ${name}`);
    for (const [path, sha256] of Object.entries(source.assets)) register({path, sha256, deployment});
    sources.set(deployment, source);
  }
  return {records, sources};
}

export async function withLock(path, action) {
  const lock = await open(path, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw Error(`Release operation already locked: ${path}`);
    throw error;
  });
  try { return await action(); }
  finally {
    await lock.close();
    await rm(path, {force: true});
  }
}

// Publish only complete bytes, including if interrupted or another process wins.
async function writeNew(path, bytes) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, bytes, {flag: 'wx'});
    await link(temp, path);
  } finally {
    await rm(temp, {force: true});
  }
}

function deploymentDelta(deployment, {receipt, hashes}, {records, sources}) {
  const recorded = sources.get(deployment);
  const source = {revision: receipt.revision, dist: receipt.dist, assets: {}};
  let covered = 0;
  for (const [path, sha256] of hashes) {
    if (!isBundled(path)) continue;
    checkPath(path);
    const previous = records.get(path);
    if (previous) assert.equal(sha256, previous.sha256, `Immutable path changed: ${path}`);
    if (!previous || (recorded && Object.hasOwn(recorded.assets, path))) source.assets[path] = sha256;
    else covered++;
  }
  const added = Object.keys(source.assets).length;
  assert(covered + added > 0, 'No build assets in sealed release');
  if (recorded) {
    assert.deepEqual(source, recorded, `Deployment ${deployment} already recorded with different contents`);
    return {source, added: 0, covered: covered + added};
  }
  return {source, added, covered};
}

export function requireRecordedRelease(deployment, artifact, manifests) {
  assert(manifests.sources.has(deployment), `Register production ${deployment} with release:retain and commit its manifest first.`);
  assert.equal(artifact.receipt.deploymentId, deployment,
    `The previous receipt must be bound to production ${deployment}; run release:retain on that sealed dist.`);
  deploymentDelta(deployment, artifact, manifests);
}

export async function recordRelease(deployment, distDir, receiptPath, directory = manifests, options = {}) {
  const origin = fixedOrigin(deployment);
  // Concurrent checkouts may share a sealed receipt. Serialize its read/bind,
  // then the manifest read/diff/append in this checkout.
  return withLock(`${receiptPath}.lock.local`, async () => {
    const receipt = await readReceipt(receiptPath);
    if (receipt.deploymentId !== undefined) {
      assert.equal(receipt.deploymentId, deployment, 'Receipt is already bound to a different Pages deployment');
    }
    const artifact = await inspectRelease(distDir, receipt);
    return withLock(join(directory, '.record.lock'), async () => {
      const inventory = await loadRecords(directory);
      const {source, added, covered} = deploymentDelta(deployment, artifact, inventory);
      if (receipt.deploymentId === undefined) {
        // Old receipts attest local bytes only. Bind this exact tree to the
        // fixed origin before recording anything, even if it adds no chunks.
        await verifySiteAssets(origin, artifact.hashes, {concurrency: 12, ...options});
        await writeReceipt(receiptPath, {...receipt, deploymentId: deployment});
      }
      if (!inventory.sources.has(deployment)) {
        await writeNew(join(directory, `${deployment}.json`), JSON.stringify(source, null, 2) + '\n');
      }
      return {added, covered};
    });
  });
}

async function eachAsset(items, concurrency, visit) {
  const pending = items[Symbol.iterator]();
  let failure;
  async function worker() {
    for (const item of pending) {
      if (failure) return;
      try { await visit(item); }
      catch (error) { failure ??= error; return; }
    }
  }
  await Promise.all(Array.from({length: concurrency}, worker));
  if (failure) throw failure;
}

function assetUrl(origin, path) {
  // Pages serves index.html at the directory URL.
  const urlPath = path.replace(/(^|\/)index\.html$/, '$1').split('/').map(encodeURIComponent).join('/');
  return `${origin}/${urlPath}`;
}

export async function verifySiteAssets(origin, hashes, {fetchAsset = fetch, concurrency = 6, attempts = 1} = {}) {
  await eachAsset(hashes, concurrency, async ([path, sha256]) => {
    const url = assetUrl(origin, path);
    for (let attempt = 1; ; attempt++) {
      try {
        // The main domain can move. An immutable deployment can use the edge's
        // cached bytes; the digest still checks the full response.
        const request = origin === productionOrigin ? `${url}?release=${Date.now()}` : url;
        const response = await fetchAsset(request, {
          signal: AbortSignal.timeout(60_000), redirect: 'error',
        });
        assert(response.ok, `HTTP ${response.status}`);
        assert.equal(hash('sha256', Buffer.from(await response.arrayBuffer())), sha256, 'differs from sealed dist');
        return;
      } catch (error) {
        if (attempt === attempts) throw Error(`Verification failed: ${url} (${error.message})`, {cause: error});
        await delay(3_000 * attempt);
      }
    }
  });
}

export async function retainAsset({path, sha256, deployment}, {distDir, cacheDist, cacheAssets, fetchAsset = fetch}) {
  checkPath(path);
  const origin = fixedOrigin(deployment);
  const destination = join(distDir, path);
  const verify = (bytes, source) => assert.equal(hash('sha256', bytes), sha256, `Unexpected content for ${path} in ${source}`);
  const existing = await readIfPresent(destination);
  if (existing) return verify(existing, distDir);
  let bytes;
  if (cacheDist) bytes = await readIfPresent(join(cacheDist, path));
  // The older cache variable refers to the top-level assets/ only. Never
  // satisfy a lab URL with its basename from another directory.
  if (!bytes && cacheAssets && path.startsWith('assets/')) bytes = await readIfPresent(join(cacheAssets, path.slice(7)));
  if (!bytes) {
    const response = await fetchAsset(assetUrl(origin, path), {signal: AbortSignal.timeout(45_000), redirect: 'error'});
    if (!response.ok) throw Error(`${deployment}/${path}: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  verify(bytes, 'cache or fixed deployment');
  await mkdir(dirname(destination), {recursive: true});
  try { await writeNew(destination, bytes); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    verify(await readFile(destination), distDir);
  }
}

export async function retainLegacy(records, options) {
  await eachAsset(records.values(), 6, record => retainAsset(record, options));
  return records.size;
}

if (import.meta.main) {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    dist: {type: 'string'}, receipt: {type: 'string'},
  }});
  if (positionals[0] === 'record' && positionals.length === 2) {
    const deployment = positionals[1];
    fixedOrigin(deployment);
    const archived = join(releaseCache, deployment);
    const archivedReceipt = !values.dist && await readIfPresent(join(archived, receiptName));
    const distDir = resolve(values.dist ?? (archivedReceipt ? join(archived, 'dist') : join(root, 'dist')));
    const receiptPath = resolve(values.receipt ?? join(dirname(distDir), receiptName));
    const {added, covered} = await recordRelease(deployment, distDir, receiptPath);
    console.log(`Verified sealed release for ${deployment}: ${added} new immutable paths, ${covered} already recorded.`);
  } else if (!positionals.length && !values.receipt) {
    const {records} = await loadRecords();
    const count = await retainLegacy(records, {
      distDir: resolve(values.dist ?? join(root, 'dist')),
      cacheDist: process.env.STAGE_LEGACY_DIST,
      cacheAssets: process.env.STAGE_LEGACY_ASSETS,
    });
    console.log('Verified legacy XR entry files:', count);
  } else {
    throw Error('Usage: retain-legacy-scene.mjs record <deployment-id> [--dist DIR] [--receipt FILE] | retain-legacy-scene.mjs [--dist DIR]');
  }
}
