# three-mmd-loader：舞台用哪一版

舞台只加载一份 loader。源码维护在[我们的 fork](https://github.com/znzsofficial/three-mmd-loader)；安装时，pnpm 用官方 npm 包和[从 fork 生成的补丁](../patches/@yohawing__three-mmd-loader@0.9.1.patch)还原经过验证的构建。玩家的模型和贴图仍由[本地背包](./gameplay/asset-workflow.md)持有。

## 仓库与依赖

| 截至 2026-12-03 | 使用的版本 | 去哪里核对 |
|---|---|---|
| [正式舞台 `c2f4749`](https://e6db02eb.mmd-xr-stage.pages.dev) | loader 0.9.1 + fork `e147bf5`，Three r187 | [发布记录](./release-history.md) · [源码锁定清单](../loader-source.json)：355 个 loader `dist/` 文件 |
| 我们的 fork | [`main@e147bf5`](https://github.com/znzsofficial/three-mmd-loader/commit/e147bf5) | 准许异步提供精确 PNG 透明度取样，继承共享骨缓冲、PMX／PMD 与阴影兼容、Type 0 跟骨、IK 单轴限位和 Worker 调度。使用 npm 和 `package-lock.json` |
| 官方 | [`v0.9.1@6d53bd1`](https://github.com/yohawing/three-mmd-loader/releases/tag/v0.9.1)，mmd-anim 0.5.7 | 开发依赖锁定 Three r184；舞台继续使用 r187 |

官方 tag 和 fork 都锁定 `mmd-anim@ea8153c`（0.5.7）。核心 WASM 与 `public/mmd/0.9.1/` 的 Bullet JS／WASM 来自完整性已核对的官方 npm 包。[Bullet #73](./three-mmd-loader-upstream.md#已合并bullet-空接触流形) 随包发布；两份 Bullet WASM 与此前复编回归候选逐字节一致。旧 Bullet 路径与解析 WASM 的哈希路径继续供已打开的标签页使用。

**单轴 IK 的发布范围。** 舞台开物理走已修的 JS 求值器；关物理时，支持原生求值的 PMX 走随包 WASM。[mmd-anim 候选 `a401dc4`](https://github.com/znzsofficial/mmd-anim/commit/a401dc4)复编后已通过同一 PMX/VMD 夹具，普通原衣舞段 48 帧骨矩阵与随包版逐值相同。现行导出按字节核对官方 0.9.1 的核心 WASM 与 Bullet；该候选未进入正式制品。[同动作对照](./performance/model-feature-coverage.md#受限-ik-与后相位跟骨碰撞)

旧版 `07742ab` 带 fork `55f30b5`；后续 `cd851d4` 修正 lint。按导出规范化换行后，当时只有 `subtexture-shadow.d.ts` 的类型导入有差异，[Node 22／24 CI](https://github.com/znzsofficial/three-mmd-loader/actions/runs/46249334218)通过。

## 特性归属

| 功能 | 谁提供，舞台如何使用 |
|---|---|
| Bullet 接触、材质与描边共享几何 | 官方提供接触计数、明细和按刚体区间查询；舞台据此区分手柄接触。官方代理共享几何，避免重复分配形态纹理。 |
| 阴影 | 官方提供 r187 兼容的 TSL 阴影 pass。fork 的模式 3 投影沿用附加 UV 与当前透明遮罩。舞台在 XR 关闭专用自阴影代理，保留普通投地阴影。 |
| 骨架和物理求值 | 官方在渲染同步中对每个共享骨架只更新一次。fork 优化 CCD 活跃骨链；`readRigidBodyCenters` 供失追后恢复，`createDetachedRuntime` / `exchangeRuntime` 用于开关物理时保留演员和动作。JS 位移赋予与 native 取相同绑定增量，保留原衣和动作帧。 |
| 后相位跟骨碰撞 | fork 在 Bullet 步进前给 Type 0 送当前动画姿势，继续用原有的输入处理 Type 1／2 播种与回写。舞台按 `inputWorldMatrixSpace` 转换手柄、手和道具的矩阵，使移位、转向和缩放后的角色仍能接触。[碰撞对照](./performance/model-feature-coverage.md#受限-ik-与后相位跟骨碰撞) |
| WebGPU SDEF | fork 在 `positionNode` 前完成 SDEF，本体、边线和阴影共用变形；保留用来做表面查询的原始属性。普通模型沿用 Three 蒙皮。[实绘对照](./performance/model-feature-coverage.md#webgpu-xr-的-sdef) |
| 材质、UV 与加载 | 官方求值材质形态。fork 让 PMX 模式 3 从已求值的附加 UV 取 RGBA，并为作者开边且会显现的材质保留描边。原 MMD 线宽读取作者的顶点倍率；WebGPU 换图只换底图。[纹样和描边实绘](./performance/model-feature-coverage.md#subtexture-与动态描边) |
| 静态 PNG 透明度 | loader 提供原尺寸 alpha 取样和可选的异步缓存未命中读取；WebGPU 舞台的会话 Worker 负责本地静态 PNG 解码与读回，只返回精确采样块或不透明标记。材质的 UV 判定由 loader 完成；失败走已加载图片的原路径。[首放对照](./performance/README.md#海站首次放角色) |
| Worker 求值 | 无物理的相邻待处理预览可合并，精确帧及有状态的物理输入按序。取消或旧代的结果不回写，故障可从原绑定姿势回到同步求值。舞台的实时 Bullet 交互仍同步。[回放验证](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) |
| 帧时与诊断 | fork 提供可选的调试快照开关、矩阵传播合并及分段计时；舞台按需采样，不写入私有文件名。见[物理切换](./performance/physics-toggle.md)与[运行时测量](./performance/xr-runtime-performance.md)。 |
| 玩家功能 | 背包、GLB/glTF 物件、衣柜、持物、GPU 裙摆与跨后端续场由舞台实现。它们不随官方 loader 单独发版。 |

## 角色从加载到绘制

1. **文件与解析。** 准备页和运行时共用舞台的 [`assetPaths.ts`](../src/mmdImport/assetPaths.ts)：已有贴图绑定优先，其次查字面文件名，必要时在同一包内查解码别名。loader 的 [`texture-source.ts`](https://github.com/znzsofficial/three-mmd-loader/blob/7f9afb7/src/three/texture-source.ts) 负责自定义 resolver、`textureMap` 和 URL 资源；相对路径按段转义。PMD 的原始 IK 字段保留，`×4` 只在构建运行链时应用。顶点禁边转为 `mmdEdgeScale` 供绘制消费。
2. **求值与热切。** [舞台运行时](../src/mmdVrShowcase/mmdRuntime/mmdRuntime.ts)拥有当前演员、动作轨和 Bullet 世界；开关物理可原地交换求值器。JS 的 PMX 位移赋予按绑定姿势取增量，和随包 WASM 对齐。VMD 时刻与物理子步分开，暂停仍能拨衣；手部碰撞和触觉来自同一步同步 Bullet。loader 的 Worker 可独立使用；取消和超时会拒收迟到的姿势，切回同步从原绑定状态建立求值，不回滚已经执行的物理。[回退对照](./performance/bullet-step-profile.md#bullet-worker-与舞台交互)
3. **材质与变形。** [`loaded-model.ts`](https://github.com/znzsofficial/three-mmd-loader/blob/7f9afb7/src/three/loaded-model.ts)应用已展开的形态权重。WebGL 更新绘制用的绝对 UV；WebGPU 默认由稀疏计算更新位置／UV。SubTexture 表面和阴影共读求值后的 `uv1.xy`，透明度参与覆盖判定；描边使用自己的宽度和 alpha。顶点顺序为形态、骨架空间 SDEF、材质／布料位移。XR 的通用演员投影走普通阴影图；独立 loader 的 TSL 专用自阴影由 `pipeline.render` 调用，绘制后恢复渲染状态。仿终末地的局部脸影由舞台另管。[像素与深度对照](./performance/model-feature-coverage.md#subtexture-与动态描边)
4. **提交与释放。** [WebGPU 演员后端](../src/mmdVrShowcase/xr/webgpu/stageActorBackend.ts)为本房间的各个活实例准备材质，按帧供双眼绘制。舞台仅在原生 Three r187 对合适的骨架启用 `shareBoneMatrices`：表面与描边在渲染上下文中共享一个 uniform 缓冲，按活网格区分数据；大骨架沿用 Three 的骨纹理，要求上一帧骨数据的绘制沿用既有路径。挂接中途失败与退场走同一资源释放顺序。[挂接异常回归](../src/mmdVrShowcase/stage/stageActorBackend.test.ts) · [海站写入对照](./performance/quest-harbour-2026-11-28.md#表面与描边共享骨矩阵缓冲)

### 验证口径

loader 在自己的检出用 `npm run lint`、`npm run build`、`npm test` 与 `npm run test:shading` 验证；[fork `e147bf5` 的 Node 22／24 CI](https://github.com/znzsofficial/three-mmd-loader/actions/runs/46434194010)通过，覆盖其开发依赖 Three r184。舞台用 Three r187，本版从真实背包放置，核对原衣在模拟 XR 首次双眼的转色结果。[本版发布验收](./release-history.md#发布记录) · [海站写入次数和同档计时条件](./performance/README.md) · [投稿所需独立用例](./three-mmd-loader-upstream.md#takahirox-对照与兼容收口)。

## 怎么保持同步

1. `pnpm loader:upstream` 比对 npm 稳定版、tag、tarball 完整性和 `fork/main`。在 **loader 仓库**从 fork 主线合入新 tag，用 npm、锁定的原生制品和回归测试核对扩展；已有官方等价实现的改用官方代码。
2. 在**舞台仓库**更新精确版本、`pnpm-workspace.yaml` 的补丁声明和 `public/mmd/<version>/` 的 Bullet JS/WASM。旧标签页仍依赖的资源按[部署说明](./deployment.md)保留。
3. 从已提交且干净的 fork 检出运行 `pnpm loader:export <fork目录>`，再 `pnpm install`、`pnpm loader:verify`。将生成补丁、`loader-source.json`、锁文件和对应资产一起提交；不手改补丁。
4. 复验受影响路径、全套测试、构建与正常入口的画面，再按[发布流程](./deployment.md)部署同一份制品。下次正常更新原生求值器时，用同一跨界动作开、关物理各播一次，确认关节都走短弧且不超过作者步幅，普通膝肘链保持原表现。每版的实模和制品证据记入[发布记录](./release-history.md)。

[借鉴清单、上游 PR 与分支](./three-mmd-loader-upstream.md#webgpu-改动投稿建议) · [历史排障、旧基准及发布记录](./three-mmd-loader-history.md)
