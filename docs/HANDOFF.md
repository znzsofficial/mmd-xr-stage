# 会话交接｜2026-11-29

**现在可以直接玩。** [正式舞台](https://mmd-xr-stage.pages.dev) · [WebGPU 海站](https://mmd-xr-stage.pages.dev/?set=seasideTerminus&xrBackend=webgpu) · [`81f38fd` 固定部署](https://764fbb28.mmd-xr-stage.pages.dev) · [发布记录](./release-history.md#发布记录)。

本轮修复了开物理时的一种关节突转，以及碰撞体跟不上动作的问题。已用原衣测试屏幕播舞、暂停与模拟 VR 双眼；本版未测 Quest 实戴或帧时收益。[模型兼容对照](./performance/model-feature-coverage.md#受限-ik-与后相位跟骨碰撞)。

## 下次从哪里接

**下一阶段优先玩法，底层按需维护。** 放角色、播舞、开物理和拨衣已通过桌面回归。[玩法候选](./gameplay/next-actor-tools.md#候选主动表情)留作接续，下一项尚未选定。

- **性能先回访一件事：**[海站第一次放角色会不会明显停顿](./performance/README.md#海站首次放角色)。等可计时时再做同机、同档对照；出现可重复的停顿再定位。Quest 的[海站 72 Hz 实戴](./performance/README.md#下一轮海站-72-hz)另计。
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

大改求解器、Worker 接管实时交互、改变物理或灯光表现，等到有可复现的玩家问题再评估。独立投稿 UV 形态、CCD 优化和[记录开关](./performance/viewing-and-diagnostics.md#要不要加记录开关)均未排期；旧片场及恋活卡导入按需回访。

[文档索引](./README.md) · [性能与原始数据入口](./performance/README.md) · [旧标签页与失追回归](./architecture/maintenance.md#清理与验证预算) · [历史交接](./handoff-history-2026-11-26.md)。本机审图与回放索引：`local-review/README.md`。
