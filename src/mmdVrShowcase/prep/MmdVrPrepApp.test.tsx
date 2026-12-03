// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MmdVrPrepApp } from "./MmdVrPrepApp";
import { expandAssetFiles, AssetImportError, IMPORT_LIMITS } from "../../mmdImport/importArchive";
import { inspectAssets, type ImportReport } from "../../mmdImport/inspectAssets";
import { requestMmdVrEnter } from "../xr/requestMmdVrEnter";
import { useMmdVrStore } from "../mmdVrStore";
import { emptyAssetLoadProgress } from "../stage/loading/mmdAssetLoadQueue";
import type { StageSnapshot } from "../stage/stageSnapshot";
import { resolveCompanion, withAssetPath } from "../../mmdImport/assetPaths";
import { clearBackpack, useBackpack } from "../backpack/store";
import { useStageMusic } from "../music/stageMusic";
import { MMD_VR_MAX_MODELS, MMD_VR_MAX_OBJECTS } from "../backpack/sessionAssets";
import type {StartFloorSession} from '../xr/floorBackend';
import {ownImmersiveSession} from '../../xr/immersiveSessionRetirement';

vi.mock("../MmdVrOverlay", () => ({ MmdVrOverlay: () => null }));
vi.mock("../xr/requestMmdVrEnter", () => ({ requestMmdVrEnter: vi.fn(async () => "entered") }));
vi.mock("../../mmdImport/importArchive", async (original) => ({ ...await original<typeof import("../../mmdImport/importArchive")>(), expandAssetFiles: vi.fn() }));
vi.mock("../../mmdImport/inspectAssets", () => ({ inspectAssets: vi.fn() }));
vi.mock("../../xr/xrDetect", async (original) => ({ ...await original<typeof import("../../xr/xrDetect")>(), getXrSystem: () => ({ isSessionSupported: async () => true }) }));

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  clearBackpack();
  useStageMusic.getState().select(null);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  useMmdVrStore.setState({ savedStage: null, resumeStage: null, captureStage: null, phase: "idle", overlayOpen: false, presentation: "xr", assetLoad: emptyAssetLoadProgress() });
  vi.mocked(expandAssetFiles).mockReset();
  vi.mocked(inspectAssets).mockResolvedValue({ models: 1, objects: 0, motions: 0, textures: 0, issues: [] });
  vi.mocked(requestMmdVrEnter).mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function choose(file: File) {
  const input = container.querySelectorAll<HTMLInputElement>('input[type="file"]')[1];
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
}

async function mount() {
  await act(async () => root.render(<StrictMode><MmdVrPrepApp /></StrictMode>));
}

const fresh = () => container.querySelector<HTMLButtonElement>(".stage-btn-primary")!;
const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text);

describe("prep import and resume controls", () => {
  it('returns to prep on a floor renderer failure and gates only immersive re-entry until its native session ends', async()=>{
    const previous=useMmdVrStore.getState().prefs;
    const native=Object.assign(new EventTarget(),{end:vi.fn().mockRejectedValue(Error('end pending on headset'))});
    const owner=ownImmersiveSession(native as unknown as XRSession,()=>{});
    try {
      useMmdVrStore.setState({prefs:{...previous,scenery:'floor'}});
      const status:{phase:string;error?:string}={phase:'request'};
      let end!:()=>void, ready!:(fn:StartFloorSession)=>void;
      const done=new Promise<void>(ok=>{end=ok;});
      const loading=new Promise<StartFloorSession>(ok=>{ready=ok;});
      const start=vi.fn<StartFloorSession>(()=>({done,status,stop:end})), load=()=>loading;
      await act(async()=>root.render(<StrictMode><MmdVrPrepApp loadFloorBackend={load}/></StrictMode>));
      expect(fresh().dataset.xrBackend).toBe('webgl');expect(fresh().disabled).toBe(false);
      const renderer=container.querySelector<HTMLSelectElement>('[data-floor-renderer]')!;
      await act(async()=>{renderer.value='webgpu';renderer.dispatchEvent(new Event('change',{bubbles:true}));});
      expect(fresh().disabled).toBe(true);
      const file=new File(['actor'],'sample.pmx');vi.mocked(expandAssetFiles).mockResolvedValue([file]);await choose(file);
      const saved:StageSnapshot={scenery:'floor',assets:[{kind:'model',modelFile:file,bodyMotionFile:null,companionFiles:[file]}],models:[],objects:[],time:1,playing:false,loop:false,physicsEnabled:true,controllerCollisions:true};
      await act(async()=>{useMmdVrStore.setState({savedStage:saved});ready(start);});
      const resume=button('继续上次舞台')!;
       expect(resume.dataset.xrBackend).toBe('webgpu');
       await act(async()=>{renderer.value='webgl';renderer.dispatchEvent(new Event('change',{bubbles:true}));});
       expect(resume.dataset.xrBackend).toBe('webgl');expect(useMmdVrStore.getState().savedStage).toBe(saved);
       await act(async()=>{renderer.value='webgpu';renderer.dispatchEvent(new Event('change',{bubbles:true}));});
      act(()=>{resume.click();expect(start).toHaveBeenCalledWith(expect.objectContaining({resume:true}));});
      expect(requestMmdVrEnter).not.toHaveBeenCalled();
       expect(container.querySelector('.stage-app')?.hasAttribute('inert')).toBe(true);
       await act(async()=>{owner.end();status.error='No first tracked draw';end();});
       expect(container.querySelector('[role="alert"]')?.textContent).toContain('WebGL');
       expect(useBackpack.getState().files[0]).toBe(file);expect(useMmdVrStore.getState().savedStage).toBe(saved);
       expect(container.querySelector('.stage-app')?.hasAttribute('inert')).toBe(false);
       expect(native.end).toHaveBeenCalledOnce();
       expect(resume.disabled).toBe(true);expect(button('屏幕观看')?.disabled).toBe(false);
       await act(async()=>resume.click());expect(requestMmdVrEnter).not.toHaveBeenCalled();
       await act(async()=>{native.dispatchEvent(new Event('end'));});
       expect(resume.disabled).toBe(false);
       expect(resume.dataset.xrBackend).toBe('webgl');await act(async()=>resume.click());
       expect(requestMmdVrEnter).toHaveBeenCalledWith(expect.objectContaining({resume:true}));
       expect(renderer.disabled).toBe(false);
       start.mockImplementationOnce(()=>({done:new Promise<void>(()=>{}),status:{phase:'request'},stop:vi.fn()}));
       await act(async()=>{renderer.value='webgpu';renderer.dispatchEvent(new Event('change',{bubbles:true}));});
       expect(resume.dataset.xrBackend).toBe('webgpu');
       await act(async()=>resume.click());
       expect(start).toHaveBeenCalledTimes(2);
    } finally {native.dispatchEvent(new Event('end'));useMmdVrStore.setState({prefs:previous});}
  });
  it('offers screen playback even when insecure LAN access disables immersive entry', async()=>{
    Object.defineProperty(window,'isSecureContext',{configurable:true,value:false});await mount();
    expect(fresh().disabled).toBe(true);const screen=button('屏幕观看')!;expect(screen.disabled).toBe(false);
    await act(async()=>screen.click());expect(requestMmdVrEnter).not.toHaveBeenCalled();expect(useMmdVrStore.getState()).toMatchObject({presentation:'screen',overlayOpen:true});
    await act(async()=>useMmdVrStore.getState().closeOverlay());
  });
  it("enters an empty stage before importing anything", async () => {
    await mount();
    expect(useBackpack.getState().entries).toEqual([]);
    expect(fresh().disabled).toBe(false);
    await act(async () => fresh().click());
    expect(requestMmdVrEnter).toHaveBeenCalledWith(expect.objectContaining({ assets: [], resume: false }));
  });

  it("makes prep inert for the WebGL XR overlay and restores launch focus on exit", async () => {
    await mount();
    const prep = container.querySelector(".stage-app")!;
    const launch = fresh();
    vi.mocked(requestMmdVrEnter).mockImplementationOnce(async () => {
      useMmdVrStore.getState().openOverlay();
      useMmdVrStore.getState().setPhase("entering");
      return "entered";
    });
    launch.focus();
    await act(async () => launch.click());
    expect(prep.hasAttribute("inert")).toBe(true);
    launch.blur(); // The scene owns focus on its exit button while this prep is inert.
    await act(async () => useMmdVrStore.getState().closeOverlay());
    expect(prep.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(launch);
  });

  it("keeps an existing catalog usable after a later ZIP fails", async () => {
    await mount();
    const model = new File(["model"], "character.pmx");
    vi.mocked(expandAssetFiles).mockResolvedValueOnce([model]);
    await choose(new File(["zip"], "models.zip"));
    expect(container.textContent).toContain("character.pmx");
    expect(container.textContent).toContain("导入检查");
    const enter = container.querySelector<HTMLButtonElement>(".stage-btn-primary")!;
    expect(enter.disabled).toBe(false);
    vi.mocked(expandAssetFiles).mockRejectedValueOnce(new AssetImportError("archive", "broken.zip"));
    await choose(new File(["broken"], "broken.zip"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("导入失败");
    expect(container.textContent).toContain("character.pmx");
    await act(async () => enter.click());
    expect(useBackpack.getState().entries.map(e => e.file)).toEqual([model]);
    expect(vi.mocked(requestMmdVrEnter).mock.lastCall?.[0].assets).toEqual([]);
  });

  it("keeps the backpack on exit, protects saved files and clears assets separately from music", async () => {
    await mount();
    const file = new File(["pmx"], "saved.pmx"), unused = new File(["pmx"], "unused.pmx"), motion = new File(["vmd"], "walk.vmd");
    vi.mocked(expandAssetFiles).mockResolvedValueOnce([file, unused, motion]);
    await choose(new File(["zip"], "models.zip"));
    const ids = useBackpack.getState().entries.map(e => e.id);
    const saved: StageSnapshot = { assets: [{ kind: "model", modelFile: file, companionFiles: [file, unused, motion], bodyMotionFile: motion }],
      models: [], objects: [], time: 65, playing: false, loop: false, physicsEnabled: false, controllerCollisions: true };
    await act(async () => {
      useMmdVrStore.getState().openOverlay();
      useMmdVrStore.getState().markEntered();
      useMmdVrStore.getState().setStageCapture(() => saved);
      useMmdVrStore.getState().closeOverlay();
    });
    expect(useBackpack.getState().entries.map(e => e.id)).toEqual(ids);
    expect([...container.querySelectorAll(".stage-tile-remove")].map(el => el.getAttribute("aria-label"))).toEqual(["从背包移除: unused.pmx"]);
    const resume = button("继续上次舞台")!;
    expect(resume.disabled).toBe(false);
    expect(container.textContent).toContain("1:05");
    await act(async () => resume.click());
    expect(requestMmdVrEnter).toHaveBeenCalledWith(expect.objectContaining({ resume: true }));
    await act(async () => fresh().click());
    expect(vi.mocked(requestMmdVrEnter).mock.lastCall?.[0]).toMatchObject({ resume: false, assets: [] });
    await act(async () => useStageMusic.setState({ name: "track.wav" }));
    await act(async () => button("清空资产与上次舞台")!.click());
    expect(useBackpack.getState().files).toEqual([]);
    expect(button("继续上次舞台")).toBeUndefined();
    expect(fresh().disabled).toBe(false);
    expect(useStageMusic.getState().name).toBe("track.wav");
    container.querySelector<HTMLDetailsElement>(".stage-settings")!.open = true;
    await act(async () => button("移除音乐")!.click());
    expect(useStageMusic.getState().name).toBeNull();
  });

  it("catalogs every model, object and motion without filling stage slots or assigning a global motion", async () => {
    await mount();
    const models = Array.from({ length: MMD_VR_MAX_MODELS + 1 }, (_, i) => new File(["model"], `${i}.pmx`));
    const objects = Array.from({ length: MMD_VR_MAX_OBJECTS + 1 }, (_, i) => new File(["object"], `${i}.glb`));
    const catalogFiles = [...models, ...objects, new File(["vmd"], "body.vmd"), new File(["vpd"], "pose.vpd")];
    const imported = [...catalogFiles, new File(["png"], "face.png")];
    vi.mocked(expandAssetFiles).mockResolvedValueOnce(imported);
    await choose(new File(["zip"], "pack.zip"));
    expect(useBackpack.getState().entries.map(e => e.file)).toEqual(catalogFiles);
    expect(useBackpack.getState().files).toEqual(imported);
    const catalog = container.querySelector('[aria-labelledby="backpack-heading"]')!;
    expect(catalog.querySelectorAll("li")).toHaveLength(catalogFiles.length);
    expect(catalog.querySelector('input, select, [aria-pressed]')).toBeNull();
    await act(async () => fresh().click());
    expect(vi.mocked(requestMmdVrEnter).mock.lastCall?.[0].assets).toEqual([]);
  });

  it("rejects an import that would exceed the shared budget without mutating the backpack", async () => {
    await mount();
    const pack = [new File([], "a.pmx"), new File([], "b.pmx")];
    for (const file of pack) Object.defineProperty(file, "size", { value: IMPORT_LIMITS.fileBytes });
    vi.mocked(expandAssetFiles).mockResolvedValueOnce(pack);
    await choose(pack[0]);
    const extra = new File(["1"], "c.vmd");
    vi.mocked(expandAssetFiles).mockResolvedValueOnce([extra]);
    await choose(extra);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("内存预算");
    expect(useBackpack.getState().files).toEqual(pack);
  });

  it("does not republish old files when a preflight finishes after clearing", async () => {
    await mount();
    const model = new File(["model"], "old.pmx");
    let finish!: (report: ImportReport) => void;
    vi.mocked(inspectAssets).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    vi.mocked(expandAssetFiles).mockResolvedValueOnce([model]);
    await choose(model);
    expect(fresh().disabled).toBe(true);
    expect(useBackpack.getState().files).toEqual([model]);
    await act(async () => button("清空资产与上次舞台")!.click());
    await act(async () => finish({ models: 1, objects: 0, motions: 0, textures: 0, issues: [] }));
    expect(useBackpack.getState().files).toEqual([]);
    expect(container.querySelector(".stage-report-box")).toBeNull();
    expect(fresh().disabled).toBe(false);
  });

  it("keeps same-name repairs scoped to the selected reference and supports replacement and removal", async () => {
    const model = withAssetPath(new File(["model"], "character.pmx"), "model.zip/character.pmx", "model.zip");
    const other = new File(["model"], "other.pmx");
    vi.mocked(inspectAssets).mockResolvedValueOnce({ models: 2, objects: 0, motions: 0, textures: 0,
      issues: [{ kind: "missing", file: "model.zip/character.pmx", reference: "textures/face.png" }] });
    await mount();
    vi.mocked(expandAssetFiles).mockResolvedValueOnce([model, other]);
    await choose(new File(["zip"], "model.zip"));
    expect(fresh().disabled).toBe(false);
    const modelWarning = () => useBackpack.getState().entries.find(entry => entry.file === model)?.warning;
    expect(modelWarning()).toContain("textures/face.png");
    const repairInput = container.querySelectorAll<HTMLInputElement>('input[type="file"]')[2];
    const click = vi.spyOn(repairInput, "click").mockImplementation(() => {});
    async function repair(file: File) {
      await act(async () => button("为此引用选择资源文件")!.click());
      Object.defineProperty(repairInput, "files", { configurable: true, value: [file] });
      await act(async () => repairInput.dispatchEvent(new Event("change", { bubbles: true })));
    }
    const files = () => useBackpack.getState().files;
    const texture = new File(["chosen"], "face.png");
    await repair(texture);
    expect(click).toHaveBeenCalledOnce();
    expect(modelWarning()).toBeUndefined();
    expect(files()).toContain(texture);
    expect(resolveCompanion(model, "textures/face.png", files()).matches[0]).toBe(texture);
    expect(resolveCompanion(other, "face.png", files()).matches).toEqual([]);

    const regular = new File(["regular"], "face.png");
    vi.mocked(expandAssetFiles).mockResolvedValueOnce([regular]);
    await choose(regular);
    expect(resolveCompanion(model, "textures/face.png", files()).matches[0]).toBe(texture);
    expect(resolveCompanion(other, "face.png", files()).matches[0]).toBe(regular);

    const replacement = new File(["replacement"], "face.png");
    await repair(replacement);
    expect(files()).not.toContain(texture);
    expect(resolveCompanion(model, "textures/face.png", files()).matches[0]).toBe(replacement);
    expect(resolveCompanion(other, "face.png", files()).matches[0]).toBe(regular);
    const remove = container.querySelector<HTMLButtonElement>('[aria-label="移除: face.png (model.zip/character.pmx · textures/face.png)"]')!;
    await act(async () => remove.click());
    expect(files()).not.toContain(replacement);
    expect(resolveCompanion(model, "textures/face.png", files()).matches).toEqual([]);
    expect(resolveCompanion(other, "face.png", files()).matches[0]).toBe(regular);
    click.mockRestore();
  });

  it("shows asset load failures with per-file diagnostics on the prep page", async () => {
    useMmdVrStore.setState({
      assetLoad: {
        ...emptyAssetLoadProgress(),
        failures: [{ id: "f1", fileName: "dress.pmx", phase: "model", message: "VERTEX_COUNT_MISMATCH" }],
      },
    });
    await act(async () => root.render(<MmdVrPrepApp />));
    const warning = container.querySelector(".stage-alert-warning");
    expect(warning?.textContent).toContain("dress.pmx");
    expect(warning?.textContent).toContain("VERTEX_COUNT_MISMATCH");
  });
});
