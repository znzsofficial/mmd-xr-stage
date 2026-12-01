# 会话交接｜2026-12-01

**现在可以直接玩。** [正式舞台](https://mmd-xr-stage.pages.dev) · [WebGPU 摄影地台](https://mmd-xr-stage.pages.dev/?set=floor&xrBackend=webgpu) · [`4538713` 固定部署](https://d5d4883b.mmd-xr-stage.pages.dev) · [发布记录](./release-history.md#发布记录)。

WebGPU 角色工具新增[仿蓝原](./scenery/azur-promilia-render-study.md)：支持匹配脸影图和无图脸颊渐变，保留作者发亮层；两份原衣模拟双眼、切回原色和续播通过。Quest 实戴待测。

## 下次从哪里接

**下一版主目标：在屏幕和默认 WebGL VR 里，选中演员 → 画风 → 仿蓝原。** 先以璐璐卡和小玉定日光半身的脸影；WebGL 材质和入口可以并行搭，最终画面按同一基准验收。用同一角色切档并续播，双眼正确，切回原 MMD 恢复原画，同负载没有可重复的稳态退化。[画风排期和验收](./xr-rendering-stack.md#下一轮画风计划)

**可并行排查海站 WebGPU 稳态：**先配对原 MMD 的空场、同角色关物理及同舞段开物理。只对复现的主耗时动手；冷首绘与 Quest 周边细节另计。[稳态对照](./performance/README.md#下一轮海站稳态对照)。代码可并行，浏览器、GPU、全量测试和构建由主会话串行验收。本轮仅完成文档交接，开发和复测从下一轮开始。

- **下一项玩法仍待选：**底层按可复现问题维护；[主动表情、长椅落座](./gameplay/next-actor-tools.md#候选主动表情)均未开工。
- **兼容随正常更新复验：**同一角色、同一段能复现突转的动作，开、关物理各播一遍，两边关节都平顺才通过。原生修复已在本机验证，正式站仍用 0.9.1 随包 WASM。非零帧切换到解析轨道造成的跳位已有独立复现。[版本与候选](./three-mmd-loader-maintenance.md#仓库与依赖) · [切轨对照](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)。
- **如回访丝袜：**用同一原衣只拉一侧，看到「抓住左袜／右袜」后拉开、松手才应形成破口。[遮挡提示与操作](./gameplay/actor-tools.md)。

## 正式站能做什么

- **放人看舞：**屏幕和默认 VR 用 WebGL；可选 WebGPU XR。同一标签页可续接 3 名演员和 3 件物件，保留摆位和舞段。[导入与背包](./gameplay/asset-workflow.md) · [画质与 VR 操作](./gameplay/vr-controls.md)。
- **逛场景、拿道具：**16 个布景、13 件道具。海站公园通四馆，纸鸢可在各景放飞或交给角色，海站长椅可空场放飞。[地图与路线](./scenery/harbour-city.md) · [道具玩法](./gameplay/README.md)。
- **在场内改角色：**[衣柜和四款可撕丝袜](./gameplay/actor-tools.md)、[16 种快速体位](./gameplay/pose-and-body-states.md#快速体位)、[搭档与互动](./gameplay/pelvic-attachment.md)。WebGPU XR 可选原 MMD、仿终末地、[仿卡拉彼丘](./scenery/strinova-render-study.md#在舞台上切换)和[仿蓝原](./scenery/azur-promilia-render-study.md)。

## Loader 和上游 PR

舞台使用 `three-mmd-loader 0.9.1` 加 fork `e147bf5` 的生成补丁。loader 的后台求值已按序处理；场内拨衣、道具碰撞和手柄触觉仍由同步 Bullet 处理。[依赖与实现分工](./three-mmd-loader-maintenance.md) · [后台求值回放](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) · [原生制品与补丁摘要](../loader-source.json)。

**两支 loader PR 待审阅：**[大骨架容量 #53](https://github.com/yohawing/three-mmd-loader/pull/53) 和[位移赋予 #54](https://github.com/yohawing/three-mmd-loader/pull/54) 都已通过上游 Node 22／24 CI。合入并随正式包发布后，再按常规流程同步舞台。[投稿与测试记录](./three-mmd-loader-upstream.md#webgpu-改动投稿建议)。

## 未排期事项

仿卡拉彼丘和仿终末地的精修排在主目标之后，另两档的 WebGL 移植暂缓。KTX2、SMAA／TAAU、Compute 蒙皮和暂停物理休眠均未排期。大改求解器、Worker 接管实时交互、改变默认物理或灯光表现，等到有可复现的问题再评估。独立投稿 UV 形态、CCD 优化和[记录开关](./performance/viewing-and-diagnostics.md#要不要加记录开关)均未排期；旧片场及恋活卡导入按需回访。

[文档索引](./README.md) · [性能与原始数据入口](./performance/README.md) · [旧标签页与失追回归](./architecture/maintenance.md#清理与验证预算) · [历史交接](./handoff-history-2026-11-26.md)。本机审图与回放索引：`local-review/README.md`。
