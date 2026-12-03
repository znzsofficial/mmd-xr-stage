// node scripts/webgpu-actor/game-floor-smoke.cjs <local-clothed.pmx> <body.vmd> <two-site-hand-plan.json | --actor-style>
// node scripts/webgpu-actor/game-floor-smoke.cjs <local-clothed.pmx> <body.vmd> --strinova-style
// node scripts/webgpu-actor/game-floor-smoke.cjs <local-clothed.pmx> <body.vmd> --gpu-timing
// node scripts/webgpu-actor/game-floor-smoke.cjs <clothed-blink-reference.pmx> <body.vmd> --sparse-morphs
// node scripts/webgpu-actor/game-floor-smoke.cjs <local.pmx> <--milk-covered | --milk-exposed>
// node scripts/webgpu-actor/game-floor-smoke.cjs <local.pmx> <--stand-covered | --stand-exposed>
// node scripts/webgpu-actor/game-floor-smoke.cjs <local-adult.pmx> --partner [--covered | --exposed] [--partner-poses]
// node scripts/webgpu-actor/game-floor-smoke.cjs <local.pmx> --lunar-post
// node scripts/webgpu-actor/game-floor-smoke.cjs <local-clothed.pmx> --environment [--shadow-sources]
// node scripts/webgpu-actor/game-floor-smoke.cjs <small-actor-with-wrists.pmx> --story-props
// node scripts/webgpu-actor/game-floor-smoke.cjs <local.pmx> <body.vmd> --single-actor [tools wand pose materials contact clearance stockings]
// Product /?xrBackend=webgpu only. Two library identities, one live actor,
// one hardware renderer at a time. No injected menu, store actions or shortcut.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createRequire} = require('node:module');
const {pathToFileURL} = require('node:url');
const stereo = require('../../experiments/gpu-cloth/stereoShim.cjs');
const extend = require('./xr-room-shim.cjs');
const root = path.resolve(__dirname, '../..'), temp = path.join(os.tmpdir(), 'opencode');
const first = 'A-swatch.pmx', second = 'B-actor.pmx', motion = 'body.vmd', landing = [0, 0, -1.85];
const stillTakes = new Set(['--milk-covered', '--milk-exposed', '--lunar-post', '--story-props', '--stand-covered',
  '--stand-exposed', '--partner', '--handheld', '--remote-egg', '--environment']);

// Observe the status returned by the public host, never call it from the test.
function hostProbe() {
  return { name: 'observe-game-floor-handle', enforce: 'pre', transform(src, id) {
    if (!id.split('?')[0].replaceAll('\\','/').endsWith('/prep/useFloorBackend.ts')) return;
    const at='current.current=host;';
    assert.equal(src.split(at).length,2,'Update read-only observer of the prep-owned floor session');
    return src.replace(at, at+'window.labFixture.hostStatus=()=>host.status;');
  }};
}

// Import a normal folder, including the original texture tree. Keep unrelated
// actors and animations in the user's source folder outside this two-row take.
async function makeImport(folder, pmx, vmd, duplicateActor) {
  await fs.cp(path.dirname(pmx), folder, {recursive:true, filter:async file => {
    const stat = await fs.lstat(file);
    return stat.isDirectory() || stat.isFile() && /\.(png|tga|bmp|jpe?g|gif|webp|dds|spa|sph)$/i.test(file);
  }});
  // The byte-identical control must still enter the backpack as its own File.
  if (duplicateActor) await fs.copyFile(pmx, path.join(folder, first));
  else {
    const {makeSwatch} = await import('../../experiments/gpu-cloth/swatch.js');
    await fs.writeFile(path.join(folder, first), new Uint8Array(await makeSwatch().arrayBuffer()));
  }
  await Promise.all([fs.copyFile(pmx,path.join(folder,second)), vmd&&fs.copyFile(vmd,path.join(folder,motion))]);
}

function parseCli([pmx, motionOrPlan, planOrFlag, ...rest]) {
  if (stillTakes.has(motionOrPlan)) return {pmx, plan:motionOrPlan, args:planOrFlag ? [planOrFlag, ...rest] : []};
  return {pmx, vmd:motionOrPlan, plan:planOrFlag, args:rest};
}

// A take receives the same tracked-input helpers as the standalone CLI. Probe
// scripts are installed after the simulated display, before the product loads.
async function runGameFloorSmoke({pmx:pmxPath, vmd:vmdPath, plan, args=[], productRoot=root,
  cacheDir=path.join(temp, 'vite-game-floor-smoke'), duplicateActor=false, gpuTiming=false,
  pageScripts=[], diagnostic, take}) {
  assert(pmxPath && (vmdPath || stillTakes.has(plan)) && plan, 'Expected a PMX and a smoke take');
  const pmx=path.resolve(pmxPath), vmd=vmdPath && path.resolve(vmdPath);
  const milk=['--milk-covered','--milk-exposed'].includes(plan);
  const post=plan==='--lunar-post';
  const stories=plan==='--story-props';
  const stand=['--stand-covered','--stand-exposed'].includes(plan);
  const partner=plan==='--partner';
  const partnerFlags=partner?args:[];
  if(partner)assert(partnerFlags.every(f=>['--covered','--exposed','--partner-poses'].includes(f)) &&
    new Set(partnerFlags).size===partnerFlags.length && !(partnerFlags.includes('--covered')&&partnerFlags.includes('--exposed')),
    'Use --partner [--covered | --exposed] [--partner-poses]');
  const handheld=plan==='--handheld';
  const remote=plan==='--remote-egg';
  const environment=plan==='--environment';
  const withoutMotion=stillTakes.has(plan);
  const singleActor=plan==='--single-actor';
  const timing=plan==='--gpu-timing', sparse=plan==='--sparse-morphs';
  const stockingsOnly=singleActor && args.length===1 && args[0]==='stockings';
  const strinova=plan==='--strinova-style';
  const basic=plan==='--basic-style',styleOnly=basic||strinova||plan==='--actor-style',classroom=plan==='--classroom',portrait=plan==='--room-light', json = !withoutMotion && !styleOnly && !classroom && !portrait && !singleActor && !timing && !sparse && JSON.parse(await fs.readFile(plan, 'utf8'));
  const entryRoom=stories?'pool':post?'astralCourt':portrait?args[0]:classroom?'classroom':'floor';
  if(portrait)assert(['classroom','seasideTerminus'].includes(entryRoom),'Expected a lit portrait room');
  const sites = json && (json.plan ?? json).sites.map(({start,end,spot,radial,marks,mat}) => ({start,end,spot,radial,marks,mat}));
  if(json)assert.equal(sites.length, 2);
  const productPath = path.resolve(productRoot);
  // Use the target checkout's dependencies and product-specific observers for
  // an archived baseline. The tracked controller driver stays the same.
  const requireProduct = createRequire(path.join(productPath, 'package.json'));
  const {createServer} = await import(pathToFileURL(requireProduct.resolve('vite')).href);
  const probes = requireProduct('./scripts/webgpu-actor/stage-smoke-probes.cjs');
  const hands = requireProduct('./scripts/webgpu-actor/stage-smoke-hands.cjs');
  const {chromium} = require(process.env.PLAYWRIGHT_CORE || path.join(process.env.XR_SMOKE_DIR || path.join(temp,'xr-browser-smoke'),'node_modules/playwright-core'));
  const folder = await fs.mkdtemp(path.join(temp,'game-floor-files-'));
  const report = {entry:`/?xrBackend=webgpu&set=${entryRoom}`, simulated:'Quest controller input and projection display'};
  const errors = [], consoles = [];
  let server, browser, page, step = 'prepare', localProfile = false;
  try {
    await makeImport(folder,pmx,vmd,duplicateActor || strinova);
    if(sparse)await require('./game-floor-sparse-morphs.cjs').prepare(folder,pmx,first,second,motion);
    if(strinova && process.env.STRINOVA_STRAND_MASK){
      const mask=process.env.STRINOVA_STRAND_MASK, suffix='.strand-mask.png';
      assert(mask.toLowerCase().endsWith(suffix));
      const diffuse=path.basename(mask).slice(0,-suffix.length).toLowerCase();
      const matches=(await fs.readdir(folder,{recursive:true})).filter(f=>path.basename(f).toLowerCase()===diffuse);
      assert.equal(matches.length,1,'Expected one matching diffuse in the staged test copy');
      await fs.copyFile(mask,path.join(folder,matches[0]+suffix));
    }
    const shadowSources=environment&&args.includes('--shadow-sources');
    if(shadowSources)await (await import('./layout-signs.mjs')).writeSigns(folder);
    if(singleActor && args.includes('materials')) {
      // A distinguishable opaque cyan pixel, imported with the real PMX just like a skin file.
      await fs.writeFile(path.join(folder,'000-wardrobe-take.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQvPXhPwAF1gLjP4cP0gAAAABJRU5ErkJggg==','base64'));
    }
    server = await createServer({root:productPath, logLevel:'error', cacheDir,
      optimizeDeps:{include:['three/webgpu','three/tsl','@yohawing/three-mmd-loader/webgpu']},
      plugins:[hostProbe(), ...(json?[hands.driverProbe(true)]:[])], server:{host:'127.0.0.1',port:0,hmr:false,fs:{deny:['**/sample/**']}}});
    await server.listen();
    browser = await chromium.launch({channel:process.env.CHANNEL || 'msedge', headless:true,
      args:['--enable-gpu','--use-angle=d3d11','--ignore-gpu-blocklist','--disable-background-timer-throttling']});
    page = await browser.newPage({locale:'zh-CN', viewport:{width:1180,height:820}}); page.setDefaultTimeout(20000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {if (m.type()==='error') consoles.push(m.text().slice(0,350));});
    const href = new URL(report.entry,server.resolvedUrls.local[0]);
    if(timing || gpuTiming)href.searchParams.set('gpuTiming','1');
    page.on('response', r => {if(r.ok() && r.url()===new URL('/xr-input/1.0.20/meta-quest-touch-plus/profile.json',href).href)localProfile=true;});
    const init = [
      `(${stereo})(${portrait||withoutMotion||singleActor||strinova||sparse?640:240});`,
      `(${extend})();`,
      `labFixture.controllerProfile='meta-quest-touch-plus'; labFixture.hostStatus=()=>({phase:'idle'});`,
      ...pageScripts.map(install => `(${install})();`),
    ];
    if(environment)init.push(`(${require('./environment-take.cjs').display})();`);
    await page.addInitScript({content:init.join('\n')});
    await page.goto(href.href);
    const selector=page.locator('.stage-first-room select');
    assert.equal(await selector.inputValue(),entryRoom);
    await page.locator('.stage-drop-zone input[webkitdirectory]').setInputFiles(folder);
    await page.locator('.stage-report-stats').waitFor();
    const ids = await page.evaluate(probes.observeStage,{modelPath:`${path.basename(folder)}/${second}`,motionName:vmd&&`${path.basename(folder)}/${motion}`,
      optionalToon:stockingsOnly?process.env.STOCKING_OPTIONAL_TOON:undefined});
    assert.equal(ids.index,1); if(vmd)assert(ids.motion);
    await page.evaluate(async () => {window.gameTargets=await import('/scripts/webgpu-actor/game-floor-targets.js');});

    const read = () => page.evaluate(() => stageProbe.read());
    async function until(label, predicate, arg = null, timeout = 20000) {
      step = label;
      const check = `(s => {if (s.phase==='failed'||s.problem) throw Error('Stage reported a failure during '+${JSON.stringify(label)});return (${predicate})(s,${JSON.stringify(arg)})})(stageProbe.read())`;
      await (await page.waitForFunction(check,null,{timeout})).dispose(); return read();
    }
    async function target(spec) {
      step = 'find '+(spec.key ?? spec.name);
      const handle = await page.waitForFunction(s => gameTargets.find(s),spec);
      try {return await handle.jsonValue();} finally {await handle.dispose();}
    }
    const frameCount = () => window.labSession.stats.frames;
    async function frames(n=2) {
      const until = await page.evaluate(frameCount)+n;
      await (await page.waitForFunction(n=>labSession.stats.frames>=n,until)).dispose();
    }
    async function bButton() {
      step = 'physical B recalls the shared control bar';
      for(const down of [false,true,false]) {
        await page.evaluate(value => {const b=labSession.inputSources.find(s=>s.handedness==='right').gamepad.buttons[5];
          Object.assign(b,{pressed:value,touched:value,value:+value});},down);
        await frames();
      }
      await target({name:'hud:panel-drag'}); assert(localProfile,'B must be supplied by the local Quest controller profile');
    }
    // A high controller aims DOWN through the bag row at valid ground behind
    // it. A HUD release leaking into the new placement surface is detectable.
    const handOrigin={x:.17,y:1.95,z:-.42},trackedFoot={x:0,z:0};
    // For a take at a distant station, place the simulated headset and grips
    // there together. All target rays still point at the mounted world meshes.
    async function trackAt(x,z){
      trackedFoot.x=x;trackedFoot.z=z;handOrigin.x=x+.17;handOrigin.z=z-.42;
      await page.evaluate(([x,z])=>{
        labFixture.headX=x;labFixture.headZ=z;
        for(const side of ['left','right']){
          const pose={position:{x:x+(side==='right'?.15:-.25),y:1.1,z:z-.60},orientation:{x:0,y:0,z:0,w:1}};
          labSession.setControllerPose(side,pose,pose);
        }
      },[x,z]);await frames(4);
    }
    async function aim(point) {
      const reads=await page.evaluate(([at,from])=>{labSession.aimRay('right',at,from);return labSession.stats.targetRayReads.right;},[point,handOrigin]);
      await (await page.waitForFunction(n=>labSession.stats.targetRayReads.right>=n+2,reads)).dispose(); await frames();
    }
    async function trigger(down, retiring=false) {
      const count=await page.evaluate(d=>{labSession.queueSelect('right',d);return labSession.stats.selectEvents.length;},down);
      await (await page.waitForFunction(([n,type])=>labSession.stats.selectEvents.length>n && labSession.stats.selectEvents.at(-1).type===type,[count,down?'selectstart':'selectend'])).dispose();
      if(!retiring)await frames();
    }
    async function click(key, opts={}) {
      await aim(await target({key,toy:opts.toy}));step='ray clicks '+key;await trigger(true);await trigger(false,opts.retiring);
    }
    async function idleRay() {await aim(null);}
    async function pickMounted(id) {
      await aim(await target({name:`backpack:pick:${id}`}));await trigger(true);await trigger(false);
    }
    async function placeFromBag(name,point,before,live=0,beforeRelease) {
      await bButton();await click('hudBackpack');await target({name:'hud-backpack'});
      const row=await target({key:'hudPlace',row:name});
      if(!live)assert(await page.evaluate(n=>!!gameTargets.find({key:'hudPlace',row:n}),name===first?second:first));
      const k=(.012-handOrigin.y)/(row[1]-handOrigin.y);
      assert(k>1 && Math.hypot(handOrigin.x+k*(row[0]-handOrigin.x)-trackedFoot.x,handOrigin.z+k*(row[2]-handOrigin.z)-trackedFoot.z)<7.9,'Aim the bag row over nearby ground');
      await aim(row);await trigger(true);assert(!await page.evaluate(n=>gameTargets.model(n).draft,name));
      let s=await read();assert(s.live===live && s.modelCount===live && s.placeCommands===before);
      await trigger(false);await until('bag row opens only its draft',(s,[n,b,l])=>gameTargets.model(n).draft && s.live===l && s.modelCount===l && s.placeCommands===b,[name,before,live]);
      await aim([point[0],.012,point[2]]);await until('real ground preview',(s,n)=>gameTargets.model(n).draft && s.previewMs!=null,name);
      await trigger(true);s=await read();assert(s.live===live && s.placeCommands===before && s.filesIntact);
      if(beforeRelease)await beforeRelease();
      await trigger(false);assert.equal((await read()).placeCommands,before+1);
    }

    const empty=await read();assert(empty.filesIntact && !empty.floor && !empty.live && !empty.hasBinding && empty.room===entryRoom);
    step='original VR launch';await page.locator('.stage-launch-row button.stage-btn-primary[data-xr-backend="webgpu"]').click();
    await until('real room active',(s,room)=>s.phase==='active' && s.ready && s.room===room && (room!=='floor'||s.floor?.assets===0) && !!labSession.first && !!document.querySelector('[data-xr-host="webgpu"][data-phase="active"]'),entryRoom);
    assert.deepEqual(await page.evaluate(()=>labSession.stats.slices),{left:0,right:1});

    // Dismiss the one-time intro so the first B press has to actually work.
    if(await page.evaluate(()=>!!gameTargets.find({key:'hudBack'})))await click('hudBack');
    await target({name:'watch:quiet'});await idleRay();
    if(take){
      await take({page,ids,click,aim,trigger,until,bButton,frames,target,idleRay,pickMounted,placeFromBag,first,second,hands,sites});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      return;
    }
    if(timing){
      const take=require('./game-floor-timing.cjs');
      const result=await take({page,click,until,bButton,target,idleRay,pickMounted,ids,place:()=>placeFromBag(second,landing,0)});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result,null,2));return;
    }
    if(sparse){
      await placeFromBag(second,landing,0);
      const result=await require('./game-floor-sparse-morphs.cjs').run({page,ids,click,until,bButton,frames,target,pickMounted,aim,trigger,idleRay,placeFromBag,first,second,landing});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result,null,2));return;
    }
    if(environment){
      await placeFromBag(second,landing,0);
      const result=await require('./environment-take.cjs').run({page,bButton,click,aim,trigger,target,until,frames,idleRay,shadowSources});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result));return;
    }
    if(post||stories){
      const play=stories?require('./game-floor-stories.cjs'):require('./game-floor-post.cjs');
      const result=await play({page,click,until,bButton,frames,target,aim,trigger,pickMounted,ids,placeFromBag,trackAt,actorName:second,first});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result,null,2));return;
    }
    if(handheld){
      await placeFromBag(second,landing,0);
      const result=await require('./game-floor-handheld.cjs')({page,ids,click,until,bButton,frames,target,pickMounted,aim,trigger});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result,null,2));return;
    }
    if(remote){
      await placeFromBag(second,landing,0);
      const result=await require('./game-floor-egg.cjs')({page,ids,click,until,bButton,frames,target,pickMounted});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result));return;
    }
    if(stand||partner){
      await placeFromBag(second,landing,0);
      const take=partner?require('./game-floor-partner.cjs'):require('./game-floor-stand.cjs');
      const result=await take({page,ids,click,until,bButton,frames,target,pickMounted,aim,trigger,idleRay,
        exposed:partner?partnerFlags.includes('--exposed'):plan==='--stand-exposed',partnerPoses:partnerFlags.includes('--partner-poses')});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result,null,2));return;
    }
    if(milk){
      await placeFromBag(second,landing,0);
      const result=await require('./game-floor-milk.cjs')({page,ids,click,until,bButton,frames,target,pickMounted,aim,trigger,exposed:plan==='--milk-exposed'});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result,null,2));return;
    }
    if(portrait){
      await placeFromBag(second,landing,0);
      const result=await require('./room-light-take.cjs')({page,ids,click,until,bButton,frames,target,pickMounted,idleRay,aim,trigger,room:entryRoom});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(result));return;
    }
    if(singleActor){
      await placeFromBag(second,landing,0);
      const actor=await until('selected clothed actor in the game room',s=>s.ready&&s.live===1&&s.selected&&s.actor?.evaluations>0,null,120000);
      if (actor.missingFixtureToon) { await click('loadContinue'); if(actor.fixtureBagNotice) await click('hudBack'); }
      const ctx={page,ids,click,until,bButton,frames,target,pickMounted,aim,trigger,idleRay};
      const takes={tools:'./game-floor-actor-tools.cjs',wand:'./game-floor-wand.cjs',pose:'./game-floor-pose-take.cjs',materials:'./game-floor-materials.cjs',
        contact:'./game-floor-contact.cjs',clearance:'./game-floor-clearance.cjs',stockings:'./game-floor-stockings.cjs'};
      const phases=args.length?args:['tools','wand','pose'];
      for(const phase of phases){
        assert(Object.hasOwn(takes,phase),`Unknown actor take: ${phase}`);
        const result=await require(takes[phase])(ctx);
        await until('same actor after '+phase,(s,id)=>s.ready&&s.live===1&&s.runtimeId===id&&s.selected,actor.runtimeId);
        console.log(phase,JSON.stringify(result));
      }
      // A partially repaired outfit cannot make a valid resume snapshot. This
      // opt-in fixture checks its complete stocking route on this live actor.
      if(actor.missingFixtureToon){
        await bButton();await click('settingsVrDesktopExit',{retiring:true});
        await until('retire partial fixture after its stocking take',s=>s.phase==='ended'&&!s.overlay&&!s.live);
        assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);return;
      }
      const resumed=await checkFallback();
      await bButton();await click('settingsVrDesktopExit',{retiring:true});
      await until('retire resumed actor',s=>s.phase==='ended'&&!s.overlay&&!s.live);
      const adapters=await page.evaluate(()=>labFixture.adapters);
      assert(adapters.some(a=>a.xrCompatible)&&adapters.every(a=>a.vendor&&!a.fallback&&!/swiftshader|warp|software|llvmpipe/i.test(JSON.stringify(a))));
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log('WebGL fallback and XR continue',JSON.stringify({restoredAt:resumed.time,...report.webgl}));return;
    }
    if(strinova){
      await placeFromBag(second,landing,0);
      report.style=await require('./strinova-take.cjs')({page,ids,click,until,bButton,frames,target,pickMounted,idleRay,placeFromBag,first});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);
      console.log(JSON.stringify(report,null,2));return;
    }
    report.emptyEyes=await page.evaluate(probes.inspectEyes,'empty');
    const base=report.emptyEyes;assert(base.different>100 && base.controls.every(n=>n===0) && base.matched.every((n,i)=>n<base.crossed[i]*.4),'Wrong final XR eye assignment');

    await placeFromBag(second,landing,0);
    if(classroom){
      await until('classroom PMX placed',s=>s.ready&&s.selected&&s.visible&&s.actor?.evaluations>0,null,60000);
      await click('hudChangeMotion');await click('hudApplyBody');await until('classroom VMD playing',s=>s.playing&&s.time>.1&&s.actor.poseSeconds>0);
      await bButton();await click('settingsMmdVrPause');const held=await until('held dance',s=>!s.playing&&s.hasBinding&&s.time>0);
      await bButton();await click('hudScenery');await click('hudPool');
      await until('pool owns the empty destination',s=>s.room==='pool'&&s.ready&&!s.live&&!s.actor?.evaluations);
      assert(await page.evaluate(()=>!!gameTargets.find({name:'pool-water'})));
      if(!await page.evaluate(()=>!!gameTargets.find({key:'hudScenery'})))await bButton();await click('hudScenery');await click('hudSeasideTerminus');
      await until('station is empty',s=>s.room==='seasideTerminus'&&s.ready&&!s.live&&!s.actor?.evaluations);
      assert(!await page.evaluate(()=>!!gameTargets.find({name:'scenery:classroom'})));
      if(!await page.evaluate(()=>!!gameTargets.find({key:'hudScenery'})))await bButton();await click('hudScenery');await click('hudClassroom');
      const restored=await until('restored classroom actor',(s,t)=>s.room==='classroom'&&s.ready&&s.modelCount===1&&s.visible&&s.hasBinding&&!s.playing&&s.time===t&&s.actor?.evaluations>0,held.time,60000);
      assert.deepEqual(restored.position,held.position);assert(restored.duration===held.duration&&restored.filesIntact);
      if(await page.evaluate(()=>!!gameTargets.find({key:'hudBack'})))await click('hudBack');await target({name:'watch:quiet'});await idleRay();
      const eyes=await page.evaluate(probes.inspectEyes,'actor');assert(eyes.characterPixels.every(n=>n>180));
      await bButton();await click('settingsMmdVrPlay');await until('restored VMD resumes',(s,t)=>s.room==='classroom'&&s.playing&&s.time>t+.08,held.time);
      await bButton();await click('settingsVrDesktopExit',{retiring:true});await until('saved classroom after crossing',s=>s.phase==='ended'&&s.saved?.scenery==='classroom'&&s.saved.hasMotion);
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);console.log(JSON.stringify({entry:report.entry,held:held.time,restored:restored.time,placedAt:held.position,eyes,emptyEyes:base}));return;
    }
    if(styleOnly) {
      report.style=await require('./game-floor-style.cjs')({page,ids,click,until,bButton,frames,target,pickMounted,idleRay,basic});
      assert.deepEqual(errors,[]);assert.deepEqual(consoles.filter(x=>/shader|validation|wgsl|nodebuilder|pipeline/i.test(x)),[]);console.log(JSON.stringify(report,null,2));return;
    }
    const actor=await until('selected second PMX on GPU cloth and native Bullet',s=>s.ready && s.selected && s.live===1 && s.modelCount===1 && s.actor?.mode==='gpu' && s.actor.clothSteps>2 && s.actor.bulletSimulatedSteps>1,null,60000);
    assert(actor.visible && actor.filesIntact && !actor.hasBinding && actor.placeCommands===1 && actor.confirmedOn==='selectend');
    const atFoot = (point,at=landing) => assert(point?.length===3 && point.every((n,i)=>Math.abs(n-at[i])<.0005),`Unexpected placed foot: ${point}`);
    atFoot(actor.position);report.placement={row:2,commands:actor.placeCommands,confirmedOn:actor.confirmedOn,at:actor.position};
    await click('hudDone');await target({name:'watch:quiet'});await idleRay();
    report.actorEyes=await page.evaluate(probes.inspectEyes,'actor');assert(report.actorEyes.mono===0 && report.actorEyes.characterPixels.every(n=>n>250) && report.actorEyes.different>100,'Actor missing from one or both final color layers');

    // Replay the known original-triangle take in THIS product room. Change
    // only device grip poses, holding actor, material, camera and clock fixed.
    for(const name of ['empty','both']){step='original skirt '+name;await page.evaluate(hands.trial,{name,sites});}
    const {lift,pixels,grips}=await page.evaluate(hands.compare,false); const l=lift.both;
    assert.deepEqual(grips.empty.hold,['missing','missing']);assert.deepEqual(grips.both.hold,['grip','grip']);
    assert.deepEqual(grips.both.withdrawLeft,['missing','grip']);assert.deepEqual(grips.both.release,['missing','missing']);
    assert(l.hold.every(n=>n>18) && Math.abs(l.withdrawLeft[0])<14 && l.withdrawLeft[1]>18 && l.release.every(n=>Math.abs(n)<12),JSON.stringify(l));
    assert(pixels.both.every((pair,i)=>pair.every((n,j)=>n>10 && n>pixels.released[i][j])) && pixels.withdraw.every(pair=>pair[1]>10),JSON.stringify(pixels));
    report.handReplay={liftMm:l,eyePatchPixels:pixels};

    await pickMounted(ids.model);
    await until('actual ray selects mounted actor',s=>s.selected);await click('hudChangeMotion');await click('hudApplyBody');
    await until('selected actor body VMD on the running shared clock',(s,id)=>s.selected && s.hasBinding && s.ready && s.playing && s.time>.1 && s.actor.poseSeconds>0 && s.runtimeId===id,actor.runtimeId);
    await bButton();await click('settingsMmdVrPause');
    const paused=await until('HUD transport pauses evaluated actor',s=>s.ready && !s.playing && s.hasBinding && s.time>0 && s.time<s.duration && Math.abs(s.actor.poseSeconds-s.time)<1e-5);
    await frames(6);assert.equal((await read()).time,paused.time);
    await bButton();await click('settingsMmdVrPlay');await until('HUD resumes same actor and motion',(s,t)=>s.hasBinding && s.playing && s.time>t+.06,paused.time);
    await bButton();await click('settingsMmdVrPause');const stopped=await until('pause for handoff',s=>!s.playing && s.ready && s.hasBinding);
    // Both takes leave a placed, motion-bound actor. Cross backends through the
    // same prep buttons and check the original files, transform and held time.
    async function checkFallback(paused){
      if(!paused){
        if(!(await read()).hasBinding){
          await click('hudChangeMotion');await click('hudApplyBody');
          await until('bound VMD',s=>s.ready&&s.playing&&s.hasBinding);
        }
        if((await read()).playing){await bButton();await click('settingsMmdVrPause');}
        paused=await until('paused actor for handoff',s=>s.ready&&!s.playing&&s.hasBinding);
      }
      await bButton();await click('settingsVrDesktopExit',{retiring:true});
      const end=await until('WebGPU host and XR room retired',s=>s.phase==='ended' && !s.overlay && !s.live);
      const saved=end.floor;assert(saved?.assets===1 && saved.models===1 && saved.hasModel && saved.hasMotion && !saved.playing && saved.time===paused.time && end.filesIntact);
      assert.deepEqual(saved.position,paused.position);
      report.xr={pausedAt:paused.time,duration:paused.duration,selectEvents:await page.evaluate(()=>labSession.stats.selectEvents.length)};

      step='original WebGL screen entry';await page.locator('.stage-launch-row button.stage-btn-secondary').first().click();
      const gl=await until('same files, actor, VMD and paused time in actual WebGL room',s=>s.presentation==='screen' && s.overlay && s.ready && s.modelCount===1 && s.live===1 && s.hasBinding && s.duration>0,null,60000);
      assert(gl.filesIntact && gl.visible && !gl.playing && gl.duration===paused.duration && gl.time===paused.time);assert.deepEqual(gl.position,saved.position);
      const canvas=page.locator('.screen-picture canvas');assert(await canvas.evaluate(c=>{const gl=labFixture.screenContext=c.getContext('webgl2');return !!gl && !gl.isContextLost() && gl.drawingBufferWidth>0;}));
      await page.locator('.screen-corner button[aria-expanded]').click();await page.locator('.screen-item').filter({hasText:second}).click();
      const toggle=page.locator('.screen-actor-home > .screen-buttons button').nth(1);
      const shown=await canvas.screenshot();await toggle.click();await until('hide restored WebGL actor',s=>s.visible===false);
      const hidden=await canvas.screenshot();await toggle.click();await until('show same WebGL actor',s=>s.visible===true);
      const changed=await page.evaluate(probes.screenDiff,[shown,hidden].map(b=>b.toString('base64')));assert(changed>250);
      await page.locator('.screen-play').click();await until('WebGL VMD advances beyond restored time',(s,t)=>s.playing && s.time>t+.06,gl.time);
      await page.locator('.screen-play').click();const heldGL=await until('pause B before returning to WebGPU',s=>!s.playing);
      await page.locator('.screen-back').click();report.webgl={restoredAt:gl.time,characterPixels:changed};
      await until('WebGL renderer released',s=>!s.overlay && !s.live && labFixture.screenContext.isContextLost());

      step='original VR continue with B';await page.locator('.stage-launch-row button.stage-btn-secondary[data-xr-backend="webgpu"]').click();
      const resumed=await until('same B before put-away',(s,t)=>s.phase==='active' && s.ready && s.runtimeId && s.live===1 && s.hasBinding && !s.playing && s.time===t && s.actor?.evaluations>0,heldGL.time,60000);
      assert(resumed.filesIntact);assert.deepEqual(await page.evaluate(n=>gameTargets.model(n).mounted,second),[resumed.runtimeId]);
      return resumed;
    }

    const resumed=await checkFallback(stopped);
    await pickMounted(ids.model);await click('watchArrange');await click('hudPutAway');
    const removed=await until('B and its runtime leave the floor',s=>s.ready && !s.live && !s.modelCount && !s.duration && !s.playing && s.floor?.assets===0 && s.actor?.mode==='none' && s.actor.nodes===0);
    assert(removed.filesIntact && removed.hasBinding);assert.deepEqual(await page.evaluate(n=>gameTargets.model(n).mounted,second),[]);
    await target({name:'watch:quiet'});await idleRay();await page.evaluate(probes.inspectEyes,'baseline');
    const otherLanding=[.22,0,-1.95];await placeFromBag(first,otherLanding,1);
    const swapped=await until('A is the only placed evaluated actor',(s,n)=>{const a=gameTargets.model(n);return s.ready && s.live===1 && s.modelCount===1 && !s.runtimeId && a.selected && a.visible && a.soleFile && s.actor.evaluations>0;},first,60000);
    const a=await page.evaluate(n=>gameTargets.model(n),first);
    assert.notEqual(a.runtime,resumed.runtimeId);assert.deepEqual(a.mounted,[a.runtime]);atFoot(a.foot,otherLanding);
    assert(swapped.filesIntact && swapped.hasBinding && !swapped.time && !swapped.duration && !swapped.playing && swapped.confirmedOn==='selectend');
    await click('hudDone');await target({name:'watch:quiet'});await idleRay();
    const eyesA=await page.evaluate(probes.inspectEyes,'actor');assert(eyesA.mono===0 && eyesA.characterPixels.every(n=>n>250) && eyesA.different>100);
    await bButton();await click('settingsVrDesktopExit',{retiring:true});
    const final=await until('save only A after swap',s=>s.phase==='ended' && !s.overlay && !s.live && s.floor?.assets===1 && !s.floor.hasModel);
    assert(final.filesIntact && await page.evaluate(n=>gameTargets.model(n).soleFile,first));
    report.swap={resumedBAt:resumed.time,afterRemoval:removed.live,mountedWithA:a.mounted.length,at:a.foot,characterPixels:eyesA.characterPixels,filesIntact:final.filesIntact};
    const adapters=await page.evaluate(()=>labFixture.adapters);
    assert(adapters.some(a=>a.xrCompatible) && adapters.every(a=>a.vendor && !a.fallback && !/swiftshader|warp|software|llvmpipe/i.test(JSON.stringify(a))),'No verified hardware GPU');
    assert.deepEqual(errors,[]); console.log(JSON.stringify(report,null,2));
  } catch(e) {
    const last=await page?.evaluate(()=>({state:window.stageProbe?.read(),hostError:window.labFixture?.hostStatus?.()?.error,
      frames:window.labSession?.stats?.frames,triggers:window.labSession?.stats?.selectEvents?.slice(-5)})).catch(()=>null);
    if(last && diagnostic)last.probe=await page.evaluate(diagnostic).catch(()=>null);
    console.error('Stopped at:',step, JSON.stringify({last,localProfile,errors,consoles:consoles.slice(-3),report})); throw e;
  } finally {
    try {await browser?.close();} finally {try {await server?.close();} finally {await fs.rm(folder,{recursive:true,force:true});}}
  }
}

exports.runGameFloorSmoke = runGameFloorSmoke;
if (require.main === module) runGameFloorSmoke(parseCli(process.argv.slice(2))).catch(e=>{console.error(e);process.exitCode=1;});
