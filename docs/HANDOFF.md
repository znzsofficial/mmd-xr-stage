# 会话交接｜2026-11-30

**现在可以直接玩。** [正式舞台](https://mmd-xr-stage.pages.dev) · [WebGPU 海站](https://mmd-xr-stage.pages.dev/?set=seasideTerminus&xrBackend=webgpu) · [`21fb927` 固定部署](https://c5bd33e6.mmd-xr-stage.pages.dev) · [发布记录](./release-history.md#发布记录)。

本版[共享同房间的静态 PMX 底图](./performance/model-memory.md#同房间共享静态-pmx-底图)、[复用定格阴影](./xr-rendering-stack.md#简易地台的实时阴影复用)，并过滤[仿终末地配图衣料的远景高光](./xr-rendering-stack.md#webgpu-xr-材质抗锯齿)。已验屏幕及模拟双眼；Quest 实戴和帧时待测。海站叶簇裁切及 WebGPU 直写投影层未采用。

## 下次从哪里接

**WebGPU 海站冷首放已复现。** 发布构建桌面模拟 XR 两趟，首放最长回调停顿 **154–217 ms**，同页再放约 **94 ms**；首放约 **0.77 秒**提交双眼。独立跟踪定位到首次 PNG 透明度取样，另看到提交后的 GPU 队列完成延迟。若继续优化，先验证静态 PNG 取样移出主线程，保留原衣的镂空和半透明效果。[配对数据和验收口径](./performance/README.md#海站首次放角色)

- **下一项玩法仍待选：**底层按可复现问题维护；[主动表情、长椅落座](./gameplay/next-actor-tools.md#候选主动表情)均未开工。
- **兼容随正常更新复验：**同一角色、同一段能复现突转的动作，开、关物理各播一遍，两边关节都平顺才通过。原生修复已在本机验证，正式站仍用 0.9.1 随包 WASM。非零帧切换到解析轨道造成的跳位已有独立复现。[版本与候选](./three-mmd-loader-maintenance.md#仓库与依赖) · [切轨对照](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)。
- **如回访丝袜：**用同一原衣只拉一侧，看到「抓住左袜／右袜」后拉开、松手才应形成破口。[遮挡提示与操作](./gameplay/actor-tools.md)。

## 正式站能做什么

- **放人看舞：**屏幕和默认 VR 用 WebGL；可选 WebGPU XR。同一标签页可续接 3 名演员和 3 件物件，保留摆位和舞段。[导入与背包](./gameplay/asset-workflow.md) · [画质与 VR 操作](./gameplay/vr-controls.md)。
- **逛场景、拿道具：**16 个布景、13 件道具。海站公园通四馆，纸鸢可在各景放飞或交给角色，海站长椅可空场放飞。[地图与路线](./scenery/harbour-city.md) · [道具玩法](./gameplay/README.md)。
- **在场内改角色：**[衣柜和四款可撕丝袜](./gameplay/actor-tools.md)、[16 种快速体位](./gameplay/pose-and-body-states.md#快速体位)、[搭档与互动](./gameplay/pelvic-attachment.md)。WebGPU XR 可选原 MMD、仿终末地和[仿卡拉彼丘](./scenery/strinova-render-study.md#在舞台上切换)。

## Loader 和上游 PR

舞台使用 `three-mmd-loader 0.9.1` 加 fork `3259f1b` 的生成补丁。loader 的后台求值已按序处理；场内拨衣、道具碰撞和手柄触觉仍由同步 Bullet 处理。[依赖与实现分工](./three-mmd-loader-maintenance.md) · [后台求值回放](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) · [原生制品与补丁摘要](../loader-source.json)。

**两支 loader PR 待审阅：**[大骨架容量 #53](https://github.com/yohawing/three-mmd-loader/pull/53) 和[位移赋予 #54](https://github.com/yohawing/three-mmd-loader/pull/54) 都已通过上游 Node 22／24 CI。合入并随正式包发布后，再按常规流程同步舞台。[投稿与测试记录](./three-mmd-loader-upstream.md#webgpu-改动投稿建议)。

## 未排期事项

KTX2、SMAA／TAAU、Compute 蒙皮均未排期。大改求解器、Worker 接管实时交互、改变物理或灯光表现，等到有可复现的问题再评估。独立投稿 UV 形态、CCD 优化和[记录开关](./performance/viewing-and-diagnostics.md#要不要加记录开关)均未排期；旧片场及恋活卡导入按需回访。

[文档索引](./README.md) · [性能与原始数据入口](./performance/README.md) · [旧标签页与失追回归](./architecture/maintenance.md#清理与验证预算) · [历史交接](./handoff-history-2026-11-26.md)。本机审图与回放索引：`local-review/README.md`。
