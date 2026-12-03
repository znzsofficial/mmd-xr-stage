# 会话交接｜2026-12-02 晚间收尾

**当前正式版 [`c2f4749`](https://e6db02eb.mmd-xr-stage.pages.dev)。** [正式舞台](https://mmd-xr-stage.pages.dev) · [WebGPU 海站](https://mmd-xr-stage.pages.dev/?set=seasideTerminus&xrBackend=webgpu) · [发布记录](./release-history.md#发布记录)。前端构建、ZIP 和星球 Rapier 依赖已更新。本机 `dist/`、`stage-release.local` 和 `local-review/release-archives/e6db02eb/` 已封存同一份 677 文件制品，入口 `assets/index-levi45DC.js`。下次覆盖前按[发布流程](./deployment.md#从上一版制品生成旧标签页清单)登记 `e6db02eb`。

## 本轮已上线

- **默认 WebGL 播舞：**[跳过无几何的源网格准备](./performance/README.md#12-月-2-日webgl-跳过没有索引的演员源网格)。两份原衣每个双眼帧省 **48／42** 次；重衣双眼绘制 CPU P95 **1.4→1.2、1.4→1.1 ms**，原衣与实时投影对照通过。持续慢帧收益尚未证实。
- **续场与切画风：**`1d3806a` 修好[续场重试、WebGPU 授权后取消和两端慢帧记录](./architecture/maintenance.md#当前维护顺序)。[WebGL 首切画风](./performance/README.md#画风切换与暂停物理短对照)在准备时保留旧画面：仿卡拉彼丘约 **0.18 s**、仿终末地约 **1.51 s** 到完整双眼，两组均缩短；复切继续复用已用程序。
- **WebGPU 放人：**`b67d762` 的[大 PNG 后台准备](./performance/README.md#12-月-2-日大-png-的后台准备)把四张 2048² 底图的单张上传调用从约 **27–35 ms 降到 1.0–1.7 ms**。贴图阶段超 20.83 ms 的间隔每趟 **4→0**；确认到出画的总等待未见稳定缩短。

## 下次从这里接

**下一轮只做一个里程碑：默认 WebGL 放好重衣角色，开物理连续看舞时少卡顿。** [海站同段回放](./performance/README.md#下一轮海站稳态对照)中，重衣开物理两趟有 **14／36** 个慢间隔，关物理两趟均为零。先在当前封存版把慢帧对到 Bullet 实际子步，分清是单步更贵，还是帧慢后补步使下一帧更重；再按结果从[约束求解与碰撞检查](./performance/bullet-step-profile.md#091-海站重衣实模复测)里选一项可等价省掉的工作。

**上线条件：**同机、同档、同机位、同舞段的正反对照均减少慢帧比例，较慢的一批帧更快，连续慢帧没有变长；普通角色无退化，原衣姿态和第一次拨衣保持。复现不稳就保留基线，不降画质或物理精度。先用桌面模拟双眼；Quest 3S [实得 72 Hz 两后端短配对](./performance/next-quest-export.md#海站72-hz-两后端短对照)和[周边细节](./performance/next-quest-export.md#海站长椅72-hz-周边细节对照)另做，当前版未实戴。

**试过并保持正式路径：**[WebGPU 首放异步管线](./performance/README.md#12-月-2-日冷首帧异步管线对照)未稳定缩短总等待，[与上传重叠](./performance/README.md#冷首帧接续实验)未过首帧画面对照；[暂停物理休眠](./performance/README.md#画风切换与暂停物理短对照)通过夹具首碰，五组实模未减少步进；[少写一次骨矩阵](./performance/README.md#12-月-2-日webgl-跳过没有索引的演员源网格)无稳定收益。长袖[已发布的胸前校正](./performance/gpu-cloth-lab.md#上衣穿过长袖的显示修正)保留，正常距离所查短边来自原衣里衬。其他候选见[性能取舍](./performance/README.md#当前版本与回访条件)。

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
