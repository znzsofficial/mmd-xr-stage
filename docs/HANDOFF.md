# 会话交接｜2026-12-03 角色上场后的站姿帧率

**当前正式版 [`c2e576d`](https://af5a1d3d.mmd-xr-stage.pages.dev)。** [正式舞台](https://mmd-xr-stage.pages.dev) · [WebGPU 海站](https://mmd-xr-stage.pages.dev/?set=seasideTerminus&xrBackend=webgpu) · [发布记录](./release-history.md#发布记录)。本机 `dist/` 和 `stage-releases.local/af5a1d3d/` 是同一份 687 文件制品，入口 `assets/index-DOe3_Zu-.js`。[旧标签页增量](../scripts/legacy-scene/af5a1d3d.json)已登记。

## 最近已上线

- **代码审查整改：**会在拖放事件内取齐文件，补图不串模型，续场不恢复已经收回的演员。两种 XR 后端共享退场门闩；失追或换柄后需先松键或回中，按钮、衣柜与角色工具按手势和实例归属处理。WebGPU 宿主与演员后端进入正式 TypeScript 检查，共享布料核心；生产发布只上传验过的封存副本。1,266 项舞台、69 项工具测试及成品模拟双眼通过，未测 Quest 实戴。
- **前端依赖：**`c2f4749` 更新 Vite 8.4.1、React 插件 6.3.1、zip.js 2.25.1、Rapier 0.21.0。全量检查与模拟 XR 跑跳、同页重进、旧标签页放人与行走通过；星球按需物理分块的构建 gzip 量约 **0.84→1.66 MB**。[发布验证](./release-history.md#发布记录)
- **默认 WebGL 播舞：**[跳过无几何的源网格准备](./performance/README.md#12-月-2-日webgl-跳过没有索引的演员源网格)。两份原衣每个双眼帧省 **48／42** 次；重衣双眼绘制 CPU P95 **1.4→1.2、1.4→1.1 ms**，原衣与实时投影对照通过。持续慢帧收益尚未证实。
- **续场与切画风：**`1d3806a` 修好[续场重试、WebGPU 授权后取消和两端慢帧记录](./architecture/maintenance.md#当前维护顺序)。[WebGL 首切画风](./performance/README.md#画风切换与暂停物理短对照)在准备时保留旧画面：仿卡拉彼丘约 **0.18 s**、仿终末地约 **1.51 s** 到完整双眼，两组均缩短；复切继续复用已用程序。
- **WebGPU 放人：**`b67d762` 的[大 PNG 后台准备](./performance/README.md#12-月-2-日大-png-的后台准备)把四张 2048² 底图的单张上传调用从约 **27–35 ms 降到 1.0–1.7 ms**。贴图阶段超 20.83 ms 的间隔每趟 **4→0**；确认到出画的总等待未见稳定缩短。

## 下次从这里接

**唯一里程碑：默认 WebGL XR 放好原衣角色后，没绑定动作，站定或转头观看都流畅。** [当前版桌面证据](./performance/README.md#角色放下后的站姿帧率)：固定机位 **0/5,273**；同机位扫视只有开物理第二段出现 **11/777** 个慢间隔，最长连续 3 个。演员更新、Bullet 调用和双眼绘制 CPU 同时变慢；独立线程探针 **0/2,603**，尚未定位原因。当前没有待发布的提速候选。

**恢复时先跑：**从 `stage-releases.local/af5a1d3d/dist` 用本机 `local-review/README.md` 的 `--standing --standing-turn` 命令，海站同一长椅、同一原衣和画质，量空场、开物理、关物理、复开。复现后才另加 `--bullet-thread-trace`，对照实际子步、工作量和渲染线程时间；跑不出就用贴图齐全、更重的原衣继续查站姿。准备、摆放及首次出画等待单列。

**此前播舞试样。** [12 月 3 日复测](./performance/README.md#12-月-3-日旧路线复测) 52 趟只有 2 个孤立慢间隔；封存 `a90e384` 的模拟岛索引有小幅离线收益。包围盒、少写骨矩阵和静置休眠在实模上也未有稳定收益。站姿量出瓶颈后再选候选。

**上线条件：**同机同档同画质、同原衣站姿的正反对照，较慢的一批帧更快，慢帧比例下降时连续卡顿也不变长。普通角色、双眼原衣和第一次拨衣保持，播舞只做防退化。桌面先用模拟双眼；Quest 3S 的实际呈现单列，当前版未实戴。

**引擎取舍：**正式站沿用 Three／Bullet。没有找到能直接接入现有舞台、保持原衣和拨衣触觉且有实测收益的替换库；Babylon 教室留作独立对照。[迁移代价与证据边界](./three-tooling.md#什么时候再考虑迁移) · [其他渲染试样](./performance/README.md#12-月-3-日旧路线复测)。长袖[已发布的胸前校正](./performance/gpu-cloth-lab.md#上衣穿过长袖的显示修正)保留，正常距离所查短边来自原衣里衬。

**暂缓：**[非零帧切轨跳位](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)、[反复收回与切场内存](./performance/model-memory.md#quest-同一趟怎么比)、播舞专项与新玩法。Quest 有设备时先做[放置后的站姿短测](./performance/next-quest-export.md#当前专项放置后的站姿短测)，再按结果安排两后端或周边细节对照。

## 正式站能做什么

- **放人看舞：**屏幕和默认 VR 用 WebGL；「观看设置」可选 WebGPU XR。同一标签页可续接 3 名演员和 3 件物件，保留摆位和舞段。[导入与背包](./gameplay/asset-workflow.md) · [画质与 VR 操作](./gameplay/vr-controls.md)。
- **逛场景、拿道具：**16 个布景、13 件道具；准备页有 13 张空场预览。海站公园通四馆，纸鸢可在各景放飞或交给角色，海站长椅可空场放飞。[地图与路线](./scenery/harbour-city.md) · [道具玩法](./gameplay/README.md)。
- **在场内改角色：**[衣柜和四款可撕丝袜](./gameplay/actor-tools.md)、[16 种快速体位](./gameplay/pose-and-body-states.md#快速体位)、[搭档与互动](./gameplay/pelvic-attachment.md)。画风可选原 MMD、[仿蓝原](./scenery/azur-promilia-render-study.md)、[仿卡拉彼丘](./scenery/strinova-render-study.md#在舞台上切换)和仿终末地。

## Loader 和上游 PR

舞台使用 `three-mmd-loader 0.9.1` 加 fork `e147bf5` 的生成补丁。loader 的后台求值已按序处理；场内拨衣、道具碰撞和手柄触觉仍由同步 Bullet 处理。[依赖与实现分工](./three-mmd-loader-maintenance.md) · [后台求值回放](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) · [原生制品与补丁摘要](../loader-source.json)。

**两支 loader PR 待审阅：**[大骨架容量 #53](https://github.com/yohawing/three-mmd-loader/pull/53) 和[位移赋予 #54](https://github.com/yohawing/three-mmd-loader/pull/54) 都已通过上游 Node 22／24 CI。合入并随正式包发布后，再按常规流程同步舞台。[投稿与测试记录](./three-mmd-loader-upstream.md#webgpu-改动投稿建议)。

**兼容随正常更新复验：**同一角色、同一段能复现突转的动作，开、关物理各播一遍，两边关节都平顺才通过。正式站仍用 0.9.1 随包 WASM；非零帧切到解析轨道的跳位有独立复现。[版本与候选](./three-mmd-loader-maintenance.md#仓库与依赖) · [切轨对照](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)。

**其他未排期：**[主动表情、长椅落座](./gameplay/next-actor-tools.md#候选主动表情)、实时物理 Worker、独立投稿 UV 形态、CCD 优化和[记录开关](./performance/viewing-and-diagnostics.md#要不要加记录开关)。旧片场及恋活卡导入按需回访；[丝袜遮挡与单侧拉撕](./gameplay/actor-tools.md)按实际反馈复查。

[文档索引](./README.md) · [性能与原始数据入口](./performance/README.md) · [旧标签页与失追回归](./architecture/maintenance.md#清理与验证预算) · [历史交接](./handoff-history-2026-11-26.md)。本机审图与回放索引：`local-review/README.md`。
