// node scripts/webgpu-actor/rooms-smoke.cjs [dist | --dev] [room ID ...]
// One browser and real GPU. Read both final projection slices and check WGSL.
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const stereo = require('../../experiments/gpu-cloth/stereoShim.cjs');
const extend = require('./xr-room-shim.cjs');

// These landmarks belong to the mounted sets, rather than the borrowed street
// scenery next to them. Both the prep selection and actual XR draw must agree.
const landmarks = {
  seasideTerminus: 'scenery:seaside-terminus',
  floor: 'scenery:floor',
  liveHouse: 'live-house',
  classroom: 'scenery:classroom',
  pool: 'scenery:pool',
  astralCourt: 'scenery:astralCourt',
  chapel: 'scenery:chapel',
  clinic: 'scenery:clinic',
  qinhuai: 'qinhuai:songhouse',
  weddingCourt: 'wedding:jiangnan-courtyard',
  lanternSuite: 'retreat:lanternSuite',
  moonSpa: 'retreat:moonSpa',
  glassPlanet: 'planet:crust',
  velvetStudio: 'velvet:studio',
  medievalChamber: 'scenery:medievalChamber',
  arcadeHall: 'scenery:arcadeHall',
};

function installRoomProbe(shaderDiag) {
  const probe = window.roomSmoke = {compilations:[], errors:[], badModules:[]};
  window.__THREE_DEVTOOLS__ = new EventTarget();
  window.__THREE_DEVTOOLS__.addEventListener('observe', ({detail:scene}) => {
    if (!scene.isScene) return;
    const afterRender = scene.onAfterRender;
    scene.onAfterRender = function (renderer, ...args) {
      afterRender.call(this, renderer, ...args);
      const session = window.labSession;
      if (!session?.inFrame || !renderer.isWebGPURenderer || renderer.xr.getSession() !== session) return;
      const solids = this.getObjectByName('player:room-solids');
      if (solids) {
        probe.solids = solids;
        probe.frame = session.stats.frames;
      }
    };
  });

  const proto = GPUDevice.prototype;
  const createShaderModule = proto.createShaderModule;
  const sources = shaderDiag ? new WeakMap() : null;
  proto.createShaderModule = function (descriptor) {
    const module = createShaderModule.call(this, descriptor);
    const {code, label} = descriptor;
    sources?.set(module, code);
    probe.compilations.push(module.getCompilationInfo().then(({messages}) => {
      const errors = messages.filter(message => message.type === 'error');
      if (!errors.length) return;
      const lines = code.split('\n');
      for (const error of errors) probe.errors.push(`${error.message} near ${lines[error.lineNum - 1]}`);
      if (shaderDiag) probe.badModules.push({label, errors:errors.map(e => [e.lineNum, e.linePos, e.message]), code});
    }, error => probe.errors.push(String(error))));
    return module;
  };
  if (sources) {
    const createRenderPipeline = proto.createRenderPipeline;
    proto.createRenderPipeline = function (descriptor) {
      if (descriptor.label?.includes('room:')) {
        probe.badModules.push({pipeline:descriptor.label, vert:sources.get(descriptor.vertex.module),
          frag:sources.get(descriptor.fragment.module)});
      }
      return createRenderPipeline.call(this, descriptor);
    };
  }
}

async function checkSkyMotion() {
  const config = labFixture, time = performance.now();
  function shot(headX, eyeYaw) {
    return new Promise((resolve, reject) => {
      config.headX = headX;
      let frames = 0;
      const timer = setTimeout(() => reject(Error('No tracked sky frame')), 5000);
      config.take = {
        eyeY:1.55, eyeYaw, time, inputs() {},
        afterDraw(session) {
          if (++frames < 3) return;
          config.take = null;
          clearTimeout(timer);
          try { resolve(session.copyEyes()); } catch (error) { reject(error); }
        },
      };
    });
  }
  function differ(first, second) {
    return first.map((image, eye) => {
      let changed = 0;
      for (let y = 7; y < Math.min(58, image.height); y++) {
        for (let x = 6; x < Math.min(234, image.width); x++) {
          const i = (y * image.width + x) * 4;
          if ([0, 1, 2].some(channel => Math.abs(image.data[i + channel] - second[eye].data[i + channel]) > 4)) changed++;
        }
      }
      return changed;
    });
  }
  try {
    const still = await shot(0, 0), walk = await shot(1.1, 0);
    const turn = await shot(0, .0015), restored = await shot(0, 0);
    return {walk:differ(still, walk), subpixelTurn:differ(still, turn), return:differ(still, restored)};
  } finally {
    config.take = null;
    config.headX = 0;
  }
}

async function readRoomFrame({landmarks, screenshot}) {
  const {eyes, rooms} = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { labFixture.take = null; reject(Error('No final eye images')); }, 5000);
    labFixture.take = {
      eyeY:1.55, eyeZ:0,
      inputs() { this.time = performance.now(); },
      afterDraw(session) {
        labFixture.take = null;
        clearTimeout(timer);
        const {solids, frame} = window.roomSmoke;
        if (frame !== session.stats.frames || !solids?.visible) {
          reject(Error('No mounted room solids on the submitted XR frame'));
          return;
        }
        const rooms = Object.keys(landmarks).filter(room => solids.getObjectByName(landmarks[room])?.visible);
        try { resolve(session.copyEyes().then(eyes => ({eyes, rooms}))); } catch (error) { reject(error); }
      },
    };
  });
  const [left, right] = eyes;
  let parallax = 0;
  const colors = new Set();
  for (let y = 9; y < Math.min(225, left.height); y++) {
    for (let x = 7; x < Math.min(225, left.width); x++) {
      const i = (y * left.width + x) * 4;
      const r = left.data[i], g = left.data[i + 1], b = left.data[i + 2];
      colors.add((r >> 3) * 1024 + (g >> 3) * 32 + (b >> 3));
      if (Math.abs(r - right.data[i]) > 3 || Math.abs(g - right.data[i + 1]) > 3 || Math.abs(b - right.data[i + 2]) > 3) parallax++;
    }
  }
  const adapters = labFixture.adapters;
  const hardware = adapters.length > 0 && adapters.every(adapter => !adapter.fallback && adapter.vendor);
  const result = {rooms, colors:colors.size, parallax, hardware};
  if (screenshot) {
    const canvas = document.createElement('canvas');
    canvas.width = left.width;
    canvas.height = left.height;
    canvas.getContext('2d').putImageData(left, 0, 0);
    result.png = canvas.toDataURL('image/png').split(',')[1];
  }
  return result;
}

async function harbourStudy(page, label) {
  await page.waitForLoadState('networkidle');
  const {stats, images} = await page.evaluate(require('./harbour-stereo-take.cjs').captureHarbour);
  const out = path.resolve('local-review/screenshots/sunny-harbour');
  await fs.mkdir(out, {recursive:true});
  for (const [i, key] of ['left', 'right', 'left-step', 'right-step'].entries()) {
    await fs.writeFile(path.join(out, `xr-${key}-${label}.png`), Buffer.from(images[i], 'base64'));
  }
  console.log('Tracked coastal sky and water', JSON.stringify(stats));
  assert(stats.every(v => v.seaWalk.changed > v.seaReturn.changed + 100 && v.skyWalk.mean < 1 && v.skyTurn.changed > v.skyReturn.changed + 10),
    'Expected a fixed sky and finite moving water in both eyes');
}

async function parkStudy(page) {
  await page.waitForLoadState('networkidle');
  const {motion, parallax, images} = await page.evaluate(require('./harbour-stereo-take.cjs').capturePark);
  const out = path.resolve('local-review/screenshots/harbour-park');
  await fs.mkdir(out, {recursive:true});
  for (const [i, key] of ['left', 'right', 'basin'].entries()) {
    await fs.writeFile(path.join(out, `xr-${key}.png`), Buffer.from(images[i], 'base64'));
  }
  console.log('Urban park projection', {motion, parallax});
  assert(motion.every(n => n > 200) && parallax > 1000, 'No visible fountain motion or park parallax');
}

async function main() {
  const [dist = 'dist', ...filter] = process.argv.slice(2);
  const {sceneryIds, mainSceneryIds, isSceneryId} = await import('../../src/mmdVrShowcase/scenery/catalog.ts');
  const unknown = filter.filter(id => !isSceneryId(id));
  assert(!unknown.length, `Unknown scenery IDs: ${unknown.join(', ')}`);
  assert.deepEqual(Object.keys(landmarks).sort(), [...sceneryIds].sort(), 'Each catalogue room needs its own XR landmark');
  const rooms = filter.length ? filter : sceneryIds;

  const {ROOM_SHOTS, SHADER_DIAG, HARBOUR_STUDY, PARK_STUDY, HARBOUR_QUALITY} = process.env;
  const shots = ROOM_SHOTS ? path.resolve(ROOM_SHOTS) : null;
  if (shots) assert(shots.startsWith(path.resolve('local-review') + path.sep), 'Room screenshots belong under local-review');
  if (HARBOUR_STUDY && rooms.includes('seasideTerminus')) assert(/^[a-z0-9-]+$/.test(HARBOUR_STUDY), 'Invalid harbour screenshot label');
  const eyeSize = HARBOUR_STUDY || PARK_STUDY ? 640 : 240;

  const {createServer, preview} = await import('vite');
  const playwright = process.env.PLAYWRIGHT_CORE || path.join(process.env.XR_SMOKE_DIR || path.join(os.tmpdir(), 'opencode/xr-browser-smoke'), 'node_modules/playwright-core');
  const {chromium} = require(playwright);
  const dev = dist === '--dev', address = {host:'127.0.0.1', port:0};
  const server = dev ? await createServer({logLevel:'error', server:{...address, hmr:false}})
    : await preview({configFile:false, build:{outDir:dist}, preview:address});
  let browser;
  try {
    if (dev) await server.listen();
    browser = await chromium.launch({channel:'msedge', headless:true,
      args:['--enable-gpu', '--no-proxy-server', '--ignore-gpu-blocklist', '--use-angle=d3d11']});
    const page = await browser.newPage({locale:'zh-CN'});
    page.setDefaultTimeout(18000);
    let messages = [];
    page.on('pageerror', error => messages.push(error.message));
    page.on('console', message => {
      const text = message.text();
      if (message.type() === 'error' || /not compatible|not supported|invalid shader|GPUValidationError|invalid node/i.test(text)) {
        messages.push(text.slice(0, 550));
      }
    });
    await page.addInitScript({content:`(${stereo})(${eyeSize}); (${extend})(); labFixture.controllerProfile='meta-quest-touch-plus'; (${installRoomProbe})(${!!SHADER_DIAG});`});
    if (HARBOUR_QUALITY) await page.addInitScript(q => localStorage.setItem('neko-virt-os.mmd-vr-showcase.v2',
      JSON.stringify({renderQuality:q})), HARBOUR_QUALITY);

    function roomUrl(room) {
      const url = new URL(server.resolvedUrls.local[0]);
      url.searchParams.set('xrBackend', 'webgpu');
      url.searchParams.set('set', room);
      return url.href;
    }
    const selector = page.locator('.stage-first-room select');
    await page.goto(roomUrl('floor'));
    const offered = await selector.locator('option:not(:disabled)').evaluateAll(options => options.map(option => option.value));
    assert.deepEqual(offered, mainSceneryIds);
    assert.equal(await selector.inputValue(), 'floor');

    if (shots) await fs.mkdir(shots, {recursive:true});
    const failures = [];
    const active = '[data-xr-host=webgpu][data-phase=active]', alert = '.stage-intro [role=alert]';
    for (const room of rooms) {
      messages = [];
      try {
        await page.goto(roomUrl(room));
        assert.equal(await selector.inputValue(), room, 'The requested room did not survive prep selection');
        await page.locator('.stage-btn-primary[data-xr-backend=webgpu]').click();
        await page.waitForFunction(([active, alert]) => !!document.querySelector(`${active}, ${alert}`), [active, alert]);
        const alerts = await page.locator(alert).allTextContents();
        assert(!alerts.length, alerts.join('; '));
        await page.waitForFunction(() => labSession.stats.submissions > 8 && labSession.stats.frames > 15);

        if (room === 'seasideTerminus' && HARBOUR_STUDY) await harbourStudy(page, HARBOUR_STUDY);
        if (room === 'seasideTerminus' && PARK_STUDY) await parkStudy(page);
        if (room === 'glassPlanet') {
          const sky = await page.evaluate(checkSkyMotion);
          assert(sky.walk.every((n, i) => n > sky.return[i] + 10) && sky.subpixelTurn.every((n, i) => n > sky.return[i] + 10), JSON.stringify(sky));
          console.log('Bilateral top-sky translation and subpixel turn:', sky);
        }
        const {png, ...frame} = await page.evaluate(readRoomFrame, {landmarks, screenshot:!!shots});
        assert.deepEqual(frame.rooms, [room], 'Wrong room in the submitted XR frame');
        assert(frame.hardware && frame.colors > 14 && frame.parallax > 20, JSON.stringify(frame));
        if (shots) await fs.writeFile(path.join(shots, room + '.png'), Buffer.from(png, 'base64'));

        await page.locator('.xr-stage-exit').click();
        await page.locator('[data-xr-host=webgpu]').waitFor({state:'detached'});
        const errors = await page.evaluate(async () => {
          await Promise.all(roomSmoke.compilations);
          return roomSmoke.errors;
        });
        assert(!errors.length, errors.slice(0, 3).join('; '));
        assert(!messages.length, messages.slice(0, 3).join('; '));
        console.log(room, frame);
      } catch (error) {
        if (SHADER_DIAG) {
          const directory = path.resolve('local-review/verification');
          await fs.mkdir(directory, {recursive:true});
          const modules = await page.evaluate(() => window.roomSmoke?.badModules ?? []).catch(() => []);
          await fs.writeFile(path.join(directory, `room-wgsl-${room}.json`), JSON.stringify(modules, null, 2));
        }
        const errors = await page.evaluate(() => window.roomSmoke?.errors ?? []).catch(() => []);
        failures.push(room);
        console.error('FAILED', room, error.message.slice(0, 540), [...new Set(messages)].slice(0, 3), errors.slice(0, 3));
      }
    }
    assert(!failures.length, 'Failed rooms: ' + failures.join(', '));
  } finally {
    try { await browser?.close(); } finally { await server.close(); }
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
