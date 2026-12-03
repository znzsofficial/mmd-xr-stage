import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {identifyDist,installPrepared,liveFiles,main,parseUploadId,productionDeploymentId} from './release-artifact.mjs';
import {inspectDist,receiptName} from './retain-legacy-scene.mjs';

test('promotion fingerprints old-tab files as well as the two entry pages, including a rename with identical bytes',async t=>{
  const root=await mkdtemp(join(tmpdir(),'stage-artifact-'));t.after(()=>rm(root,{force:true,recursive:true}));
  await mkdir(join(root,'labs/cloth'),{recursive:true});await writeFile(join(root,'index.html'),'prep');
  await assert.rejects(identifyDist(root),/missing labs\/cloth/);
  await writeFile(join(root,'labs/cloth/index.html'),'lab');const entries=await identifyDist(root);
  await writeFile(join(root,'old.js'),'legacy');const prepared=await identifyDist(root);assert.notDeepEqual(prepared,entries);
  await rename(join(root,'old.js'),join(root,'other.js'));assert.notEqual((await identifyDist(root)).sha256,prepared.sha256);
  await rename(join(root,'other.js'),join(root,'old.js'));await writeFile(join(root,'old.js'),'edited');assert.notEqual((await identifyDist(root)).sha256,prepared.sha256);
});

test('preparation restores the old directory and receipt when the staged directory cannot be installed', async t => {
  const root = await mkdtemp(join(tmpdir(), 'stage-promotion-'));
  t.after(() => rm(root, {force: true, recursive: true}));
  const dist = join(root, 'dist'), receipt = join(root, receiptName), work = join(root, 'prepare-local');
  await mkdir(dist);
  await mkdir(work);
  await writeFile(join(dist, 'old.js'), 'production');
  await writeFile(receipt, 'old receipt');

  await assert.rejects(installPrepared(work, dist, receipt, {test: 'new receipt'}), {code: 'ENOENT'});
  assert.equal(await readFile(join(dist, 'old.js'), 'utf8'), 'production');
  assert.equal(await readFile(receipt, 'utf8'), 'old receipt');

  await mkdir(join(work, 'dist'));
  await writeFile(join(work, 'dist/new.js'), 'candidate');
  await installPrepared(work, dist, receipt, {test: 'new receipt'});
  assert.equal(await readFile(join(dist, 'new.js'), 'utf8'), 'candidate');
  assert.deepEqual(JSON.parse(await readFile(receipt, 'utf8')), {test: 'new receipt'});
  assert.equal(await readFile(join(work, 'previous-dist/old.js'), 'utf8'), 'production');
});

test('deployment uses the fixed Pages URL, canonical production metadata and no user upload flags', async () => {
  await assert.rejects(main('deploy', ['--branch=preview']), /does not accept arguments/);
  const id = 'e6db02eb', uuid = `${id}-0000-0000-0000-000000000000`;
  const upload = {type: 'pages-deploy', version: 1, pages_project: 'mmd-xr-stage', deployment_id: uuid,
    url: `https://${id}.mmd-xr-stage.pages.dev`};
  const output = row => [JSON.stringify({type: 'wrangler-session'}), JSON.stringify(row), ''].join('\r\n');
  assert.equal(parseUploadId(output(upload)), id);
  assert.throws(() => parseUploadId(output({...upload, url: 'https://main.mmd-xr-stage.pages.dev'})), /fixed 8-hex/);
  assert.throws(() => parseUploadId(output({...upload, deployment_id: '12345678-0000-0000-0000-000000000000'})), /does not match/);
  const project = {
    name: 'mmd-xr-stage', subdomain: 'mmd-xr-stage.pages.dev', production_branch: 'main',
    latest_deployment: {id: 'aabbccdd'},
    canonical_deployment: {id: uuid, url: upload.url, environment: 'production', latest_stage: {status: 'success'}},
  };
  assert.equal(productionDeploymentId(project), id);
  assert.throws(() => productionDeploymentId({...project, production_branch: 'other'}), /production branch/);
});

test('full verification follows the referenced Rapier chunk and expects the retained Bullet pair', async t => {
  const root = await mkdtemp(join(tmpdir(), 'stage-live-files-'));
  t.after(() => rm(root, {force: true, recursive: true}));
  async function put(path, bytes = '') {
    const file = join(root, path);
    await mkdir(dirname(file), {recursive: true});
    await writeFile(file, bytes);
  }
  await put('index.html', '<script type="module" src="/assets/index-1234abcd.js"></script>');
  await put('labs/cloth/index.html', '<script type="module" src="/labs/cloth/assets/index-2345bcde.js"></script>');
  await put('labs/cloth/assets/index-2345bcde.js');
  await put('assets/index-1234abcd.js', '"stage-host-1234abcd.js","organ.worker-1234abcd.js",import(`./PlanetPhysics-1234abcd.js`)');
  await put('assets/stage-host-1234abcd.js');
  await put('assets/organ.worker-dQG0D6Ad.js');
  await put('assets/organ.worker-1234abcd.js');
  await put('assets/PlanetPhysics-1234abcd.js', 'const rapier = () => import(`./rapier-3456cdef.js`)');
  await put('assets/rapier-3456cdef.js');
  await put('assets/rapier-4567def0.js'); // Retired, present but unrelated to the new planet entry.
  for (const version of ['0.8.6', '0.9.0', '0.9.1']) {
    await put(`mmd/${version}/mmd_bullet.js`);
    await put(`mmd/${version}/mmd_bullet.wasm`);
  }
  const receipt = {checks: {mode: 'full'}, loaderVersion: '0.9.1'};
  const full = await liveFiles(root, {receipt, ...await inspectDist(root)});
  assert(full.selected.has('assets/rapier-3456cdef.js'));
  assert(!full.selected.has('assets/rapier-4567def0.js'));
  assert(full.selected.has('mmd/0.9.0/mmd_bullet.js'));
  assert(full.selected.has('mmd/0.9.0/mmd_bullet.wasm'));
  await rm(join(root, 'mmd/0.9.0/mmd_bullet.wasm'));
  await assert.rejects(liveFiles(root, {receipt, ...await inspectDist(root)}), /Missing from sealed dist: mmd\/0\.9\.0\/mmd_bullet\.wasm/);
});
