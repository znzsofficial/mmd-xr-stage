// Prepare both builds off to the side. Upload and verify only a sealed copy.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cp, lstat, mkdir, mkdtemp, readFile, rename, rm} from 'node:fs/promises';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  fixedOrigin, inspectDist, inspectRelease, loadRecords, pagesProject, productionOrigin,
  readReceipt, receiptName, releaseCache, requireRecordedRelease, retainLegacy, verifySiteAssets, withLock, writeReceipt,
} from './retain-legacy-scene.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = join(root, 'dist');
const receiptPath = join(root, receiptName);
const lastUpload = join(releaseCache, 'last-upload.local');
const wranglerVersion = '4.168.0';
const productionBranch = 'main';
const inherit = {cwd: root, stdio: 'inherit'};
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();

export {inspectDist};
export async function identifyDist(dir) {
  return (await inspectDist(dir)).dist;
}

async function pathExists(path) {
  try { await lstat(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function cleanRevision() {
  assert(!git('status', '--porcelain'), 'Commit the release source before preparing or promoting its dist.');
  return git('rev-parse', 'HEAD');
}

function runPackageCommand(command, args, options) {
  // Windows exposes pnpm/npx as .cmd. Only fixed tokens and the Git SHA go
  // through cmd.exe; filesystem paths are passed as cwd or environment values.
  if (process.platform === 'win32') {
    return execFileSync('cmd.exe', ['/d', '/c', [command, ...args].join(' ')], options);
  }
  return execFileSync(command, args, options);
}

function wrangler(args, options) {
  return runPackageCommand('npx', ['-y', `wrangler@${wranglerVersion}`, ...args], options);
}

function wranglerJson(args) {
  try {
    return JSON.parse(wrangler(args, {cwd: root, encoding: 'utf8', stdio: 'pipe'}));
  } catch {
    // Do not propagate the child output or JSON parse error: it can contain credentials.
    throw Error('Could not read Wrangler credentials. Sign in or set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.');
  }
}

function deploymentIdFromUrl(address, fullId) {
  const url = new URL(address);
  const id = url.hostname.split('.')[0];
  assert.equal(url.href, `${fixedOrigin(id)}/`, 'Expected an immutable URL on the production Pages project');
  assert.equal(fullId?.split('-')[0], id, 'Pages deployment ID does not match its fixed URL');
  return id;
}

export function productionDeploymentId(project) {
  assert(project?.name === pagesProject && project.subdomain === new URL(productionOrigin).hostname &&
    project.production_branch === productionBranch, 'Pages project or production branch does not match this release');
  const deployed = project.canonical_deployment;
  assert(deployed?.environment === 'production' && deployed.latest_stage?.status === 'success',
    'Could not identify the successful canonical production deployment');
  return deploymentIdFromUrl(deployed.url, deployed.id);
}

function pagesAccount() {
  let accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!accountId) {
    const {accounts} = wranglerJson(['whoami', '--json']);
    assert(accounts?.length === 1, 'Set CLOUDFLARE_ACCOUNT_ID for the existing Pages project');
    accountId = accounts[0].id;
  }
  assert(/^[a-f0-9]{32}$/i.test(accountId), 'Invalid CLOUDFLARE_ACCOUNT_ID');
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const credentials = token ? {type: 'api_token', token} : wranglerJson(['auth', 'token', '--json']);
  const headers = credentials.type === 'api_key'
    ? {'X-Auth-Key': credentials.key, 'X-Auth-Email': credentials.email}
    : {Authorization: `Bearer ${credentials.token}`};
  return {
    accountId,
    async productionId() {
      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/${pagesProject}`;
      const response = await fetch(endpoint, {
        headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(45_000),
      });
      assert(response.ok, `Could not read the production Pages deployment: HTTP ${response.status}`);
      const {success, result} = await response.json();
      assert(success, 'Cloudflare did not return the production Pages project');
      return productionDeploymentId(result);
    },
  };
}

export function parseUploadId(output) {
  const entries = output.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
  const deployments = entries.filter(entry => entry.type === 'pages-deploy');
  assert.equal(deployments.length, 1, 'Expected one Wrangler Pages upload result');
  const deployed = deployments[0];
  assert(deployed.version === 1 && deployed.pages_project === pagesProject,
    'Wrangler returned an unexpected Pages upload result');
  return deploymentIdFromUrl(deployed.url, deployed.deployment_id);
}

// Select dependencies from the new entries. The output tree also contains
// historical chunks whose names look identical apart from their hashes.
export async function liveFiles(dir, {receipt, hashes}) {
  const quick = receipt.checks?.mode === 'focused';
  const paths = new Set();
  for (const prefix of ['', 'labs/cloth/']) {
    const page = `${prefix}index.html`;
    paths.add(page);
    const html = await readFile(join(dir, page), 'utf8');
    const entries = [...html.matchAll(/(?:href|src)="\/((?:labs\/cloth\/)?assets\/[^"?#]+)"/g)]
      .map(match => match[1]);
    assert(entries.some(path => path.startsWith(`${prefix}assets/`) && /(?:^|\/)index-[\w-]+\.js$/.test(path)),
      `No built JS entry in ${page}`);
    for (const path of entries) {
      if (!quick || /(?:^|\/)index-[\w-]+\.(?:js|css)$/.test(path)) paths.add(path);
    }
  }
  const entry = [...paths].find(path => /^assets\/index-[\w-]+\.js$/.test(path));
  assert(entry, 'Missing prepared JS entry');
  if (!quick) {
    const versions = new Set(['0.8.6', '0.9.0']);
    if (receipt.loaderVersion) versions.add(receipt.loaderVersion);
    paths.add('assets/organ.worker-dQG0D6Ad.js');
    for (const path of hashes.keys()) {
      const bullet = /^mmd\/([^/]+)\/mmd_bullet\.(?:js|wasm)$/.exec(path);
      if (bullet) versions.add(bullet[1]);
      if (/^(?:scenery\/terminus\/(?:park-.*|fountain-(?:px|nx|py|ny|pz|nz))|assets\/zelkova-(?:sprays|shade|bark)-.*)\.webp$/.test(path) ||
          /^assets\/mmd_anim_wasm_bg-.*\.wasm$/.test(path) || path.startsWith('labs/cloth/assets/')) paths.add(path);
    }
    for (const version of versions) {
      paths.add(`mmd/${version}/mmd_bullet.js`);
      paths.add(`mmd/${version}/mmd_bullet.wasm`);
    }

    const js = await readFile(join(dir, entry), 'utf8');
    const organ = js.match(/organ\.worker-[\w-]+\.js/)?.[0];
    assert(organ, 'Missing current anatomy worker');
    paths.add(`assets/${organ}`);
    const host = js.match(/stage-host-[\w-]+\.js/)?.[0];
    assert(host, 'Missing optional WebGPU floor');
    paths.add(`assets/${host}`);
    const floor = await readFile(join(dir, 'assets', host), 'utf8');
    for (const [name] of floor.matchAll(/(?:(?:actorStyleMaps|endfieldGeometry)\.worker-|three\.webgpu[^/"']*?-)[\w-]+\.js/g)) {
      paths.add(`assets/${name}`);
    }

    const planets = new Set(js.match(/(?:PlanetPhysics-|planet-physics-)[\w-]+\.js/g));
    assert(planets.size, 'Missing on-demand planet physics entry');
    for (const name of planets) {
      paths.add(`assets/${name}`);
      const planet = await readFile(join(dir, 'assets', name), 'utf8');
      const rapier = [...planet.matchAll(/["'`](?:\.\/|\/assets\/)(rapier-[\w-]+\.js)["'`]/g)];
      assert(rapier.length, `Missing Rapier dependency in ${name}`);
      for (const [, dependency] of rapier) paths.add(`assets/${dependency}`);
    }
  }
  const selected = new Map([...paths].map(path => {
    assert(hashes.has(path), `Missing from sealed dist: ${path}`);
    return [path, hashes.get(path)];
  }));
  return {entry, selected};
}

async function verifyLive({entry, selected}) {
  await verifySiteAssets(productionOrigin, selected, {concurrency: 3, attempts: 3});
  console.log(`Matched ${selected.size} production pages/resources including ${entry}`);
}

function runFocusedTests(files) {
  const vitest = [], node = [];
  for (const file of files) {
    if (/^src\/.+\.(?:spec|test)\.tsx?$/.test(file)) vitest.push(file);
    else if (/^(?:scripts|experiments)\/.+\.test\.[cm]?js$/.test(file)) node.push(file);
    else throw Error(`Not a project test file: ${file}`);
    git('--literal-pathspecs', 'ls-files', '--error-unmatch', '--', file);
  }
  if (!files.length) console.log('Fast build only (no local test files selected); check the changed behavior on this dist.');
  if (vitest.length) execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...vitest], inherit);
  if (node.length) execFileSync(process.execPath, ['--test', ...node], inherit);
}

async function productionArchive(id, manifests) {
  const archive = join(releaseCache, id, 'dist');
  const previousDir = resolve(process.env.STAGE_LEGACY_DIST ?? (await pathExists(archive) ? archive : directory));
  const previousReceipt = await readReceipt(join(dirname(previousDir), receiptName)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    throw Error(`Production ${id} needs its sealed dist and receipt. Point STAGE_LEGACY_DIST at that archive.`, {cause: error});
  });
  const previous = await inspectRelease(previousDir, previousReceipt);
  requireRecordedRelease(id, previous, manifests);
  return {previousDir, previousReceipt};
}

async function copySealedDist(source, target, receipt) {
  assert((await lstat(source)).isDirectory(), `Expected a real dist directory: ${source}`);
  await cp(source, target, {recursive: true, force: false, errorOnExist: true});
  return inspectRelease(target, receipt);
}

// Roll back the old dist if installing either half fails. All paths are on
// the checkout volume, and the old receipt is replaced only by the last rename.
export async function installPrepared(work, dir, receiptPath, receipt) {
  const stage = join(work, 'dist');
  const backup = join(work, 'previous-dist');
  const stamp = join(work, receiptName);
  await writeReceipt(stamp, receipt);
  const hadDist = await pathExists(dir);
  if (hadDist) {
    assert((await lstat(dir)).isDirectory(), `Expected a real dist directory: ${dir}`);
    await rename(dir, backup);
  }
  let moved = false;
  try {
    await rename(stage, dir);
    moved = true;
    await rename(stamp, receiptPath);
  } catch (error) {
    try {
      if (moved) await rename(dir, stage);
      if (hadDist) await rename(backup, dir);
    } catch (restoreError) {
      throw new AggregateError([error, restoreError], `Restore the previous dist from ${backup}; staging was preserved`);
    }
    throw error;
  }
}

async function prepare(quick, args) {
  const revision = cleanRevision();
  const manifests = await loadRecords();
  const pages = pagesAccount();
  const previousDeploymentId = await pages.productionId();
  const {previousDir, previousReceipt} = await productionArchive(previousDeploymentId, manifests);
  const {version: loaderVersion} = JSON.parse(await readFile(join(root, 'loader-source.json'), 'utf8'));
  const files = args.map(path => relative(root, resolve(path)).replaceAll('\\', '/'));
  const checks = quick ? {mode: 'focused', files} : {mode: 'full'};
  const work = await mkdtemp(join(releaseCache, 'prepare-'));
  const stage = join(work, 'dist');
  let installed = false;
  try {
    let cacheDist = previousDir;
    // Preserve the exact old pair if the checkout root still holds the only copy.
    const archive = join(releaseCache, previousDeploymentId);
    if (relative(directory, previousDir) === '' && !await pathExists(archive)) {
      const previousArchive = join(work, 'previous-release');
      await mkdir(previousArchive);
      await copySealedDist(previousDir, join(previousArchive, 'dist'), previousReceipt);
      await writeReceipt(join(previousArchive, receiptName), previousReceipt);
      await rename(previousArchive, archive);
      cacheDist = join(archive, 'dist');
    }
    execFileSync(process.execPath, ['scripts/loader-sync.mjs', 'upstream'], inherit);
    if (quick) runFocusedTests(files);
    runPackageCommand('pnpm', ['run', quick ? 'build' : 'check'], {
      ...inherit, env: {...process.env, STAGE_RELEASE_OUT_DIR: stage},
    });
    const retained = await retainLegacy(manifests.records, {
      distDir: stage, cacheDist, cacheAssets: process.env.STAGE_LEGACY_ASSETS,
    });
    console.log('Verified legacy XR entry files:', retained);
    const {dist, hashes} = await inspectDist(stage);
    const receipt = {revision, dist, checks, loaderVersion, previousDeploymentId};
    await liveFiles(stage, {receipt, hashes});
    await withLock(`${receiptPath}.lock.local`, async () => {
      assert.equal(await pages.productionId(), previousDeploymentId, 'Production changed during preparation; archive the current version first');
      assert.equal(cleanRevision(), revision, 'Source changed during checks');
      await installPrepared(work, directory, receiptPath, receipt);
      installed = true;
    });
    console.log(`Prepared ${revision.slice(0, 7)}: ${dist.files} files, sha256 ${dist.sha256}`);
  } finally {
    if (installed || !await pathExists(join(work, 'previous-dist'))) {
      await rm(work, {recursive: true, force: true});
    }
  }
}

async function preparedReceipt() {
  const receipt = await readReceipt(receiptPath).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    throw Error('No prepared release; run pnpm run release:prepare first.', {cause: error});
  });
  assert.equal(cleanRevision(), receipt.revision, 'The prepared release belongs to another commit');
  return receipt;
}

async function deploy() {
  const receipt = await preparedReceipt();
  assert(receipt.previousDeploymentId && !receipt.deploymentId, 'Prepare a new candidate with the current release tool first');
  const work = await mkdtemp(join(releaseCache, 'upload-'));
  let uploadStarted = false;
  try {
    const snapshot = join(work, 'dist');
    const artifact = await copySealedDist(directory, snapshot, receipt);
    const targets = await liveFiles(snapshot, artifact);
    const pages = pagesAccount();
    assert.equal(await pages.productionId(), receipt.previousDeploymentId,
      'Production changed since preparation; archive it and prepare again. If the upload already succeeded, run release:live.');
    await writeReceipt(join(work, receiptName), receipt);
    assert.equal(cleanRevision(), receipt.revision, 'Source changed before upload');

    const output = join(work, 'wrangler.ndjson');
    uploadStarted = true;
    console.log(`Uploading the sealed copy at ${snapshot}`);
    wrangler(['pages', 'deploy', 'dist', `--project-name=${pagesProject}`, `--branch=${productionBranch}`,
      `--commit-hash=${receipt.revision}`, '--commit-dirty=false'], {
      cwd: work, stdio: 'inherit',
      env: {...process.env, CLOUDFLARE_ACCOUNT_ID: pages.accountId, WRANGLER_OUTPUT_FILE_PATH: output},
    });
    const deploymentId = parseUploadId(await readFile(output, 'utf8'));
    const deployed = {...receipt, deploymentId};
    const archive = join(releaseCache, deploymentId);
    await writeReceipt(join(work, receiptName), deployed);
    await rename(work, archive);
    await writeReceipt(lastUpload, deployed);
    console.log(`Saved ${fixedOrigin(deploymentId)} and its sealed dist at ${archive}`);
    try { await verifyLive(targets); }
    catch (error) { throw Error(`${error.message}. Retry with pnpm run release:live.`, {cause: error}); }
  } finally {
    // After invoking Wrangler, even an interrupted command may have uploaded.
    // In that case retain the snapshot and any output for recovery.
    if (!uploadStarted) await rm(work, {recursive: true, force: true});
  }
}

async function retryLive() {
  const deployed = await readReceipt(lastUpload).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  const snapshot = deployed?.deploymentId
    ? join(releaseCache, deployed.deploymentId, 'dist')
    : resolve(process.env.STAGE_LEGACY_DIST ?? directory);
  const receipt = deployed ?? await readReceipt(join(dirname(snapshot), receiptName));
  assert(receipt.deploymentId, 'No archived upload here; bind the published receipt with release:retain first');
  const artifact = await inspectRelease(snapshot, receipt);
  await verifyLive(await liveFiles(snapshot, artifact));
}

export async function main(action, args) {
  assert(['quick', 'prepare', 'verify', 'deploy', 'live'].includes(action), 'Expected quick, prepare, verify, deploy or live');
  assert(action === 'quick' || !args.length, `release:${action} does not accept arguments`);
  if (action === 'live') return retryLive();
  if (action === 'verify') {
    const receipt = await preparedReceipt();
    await inspectRelease(directory, receipt);
    console.log(`Matched prepared ${receipt.revision.slice(0, 7)}: ${receipt.dist.files} files, sha256 ${receipt.dist.sha256}`);
    return;
  }
  await mkdir(releaseCache, {recursive: true});
  assert((await lstat(releaseCache)).isDirectory(), 'Expected a real release archive directory');
  await withLock(join(releaseCache, 'release.lock'), () => action === 'deploy' ? deploy() : prepare(action === 'quick', args));
}

if (import.meta.main) await main(process.argv[2], process.argv.slice(3));
