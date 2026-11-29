# three-mmd-loader：舞台用哪一版

舞台只加载一份 loader。源码维护在[我们的 fork](https://github.com/znzsofficial/three-mmd-loader)；安装时，pnpm 用官方 npm 包和[从 fork 生成的补丁](../patches/@yohawing__three-mmd-loader@0.9.1.patch)还原经过验证的构建。玩家的模型和贴图仍由[本地背包](./gameplay/asset-workflow.md)持有。

## 仓库与依赖

| 截至 2026-11-29 | 使用的版本 | 去哪里核对 |
|---|---|---|
| 本项目检出 | loader 0.9.1 + fork `7f9afb7`，Three r187 | [发布记录](./release-history.md) · [源码锁定清单](../loader-source.json)：355 个 loader `dist/` 文件 |
| 我们的 fork | [`main@7f9afb7`](https://github.com/znzsofficial/three-mmd-loader/commit/7f9afb7) | 添加按模型共享骨缓冲、PMX／PMD 原稿兼容、稳定阴影与 Worker 失败恢复。使用 npm 和 `package-lock.json` |
| 官方 | [`v0.9.1@6d53bd1`](https://github.com/yohawing/three-mmd-loader/releases/tag/v0.9.1)，mmd-anim 0.5.7 | 开发依赖锁定 Three r184；舞台继续使用 r187 |

官方 tag 和 fork 都锁定 `mmd-anim@ea8153c`（0.5.7）。核心 WASM 与 `public/mmd/0.9.1/` 的 Bullet JS／WASM 来自完整性已核对的官方 npm 包。[Bullet #73](./three-mmd-loader-upstream.md#已合并bullet-空接触流形) 随包发布；两份 Bullet WASM 与此前复编回归候选逐字节一致。旧 Bullet 路径与解析 WASM 的哈希路径继续供已打开的标签页使用。

上一版 `07742ab` 带 fork `55f30b5`；后续 `cd851d4` 修正 lint。按导出规范化换行后，当时只有 `subtexture-shadow.d.ts` 的类型导入有差异，[Node 22／24 CI](https://github.com/znzsofficial/three-mmd-loader/actions/runs/46249334218)通过。

## 特性归属

| 功能 | 谁提供，舞台如何使用 |
|---|---|
| Bullet 接触、材质与描边共享几何 | 官方提供接触计数、明细和按刚体区间查询；舞台据此区分手柄接触。官方代理共享几何，避免重复分配形态纹理。 |
| 阴影 | 官方提供 r187 兼容的 TSL 阴影 pass。fork 的模式 3 投影沿用附加 UV 与当前透明遮罩。舞台在 XR 关闭专用自阴影代理，保留普通投地阴影。 |
| 骨架和物理求值 | 官方在渲染同步中对每个共享骨架只更新一次。fork 优化 CCD 活跃骨链；`readRigidBodyCenters` 供失追后恢复，`createDetachedRuntime` / `exchangeRuntime` 用于开关物理时保留演员和动作。JS 位移赋予与 native 取相同绑定增量，保留原衣和动作帧。 |
| WebGPU SDEF | fork 在 `positionNode` 前完成 SDEF，本体、边线和阴影共用变形；保留用来做表面查询的原始属性。普通模型沿用 Three 蒙皮。[实绘对照](./performance/model-feature-coverage.md#webgpu-xr-的-sdef) |
| 材质、UV 与加载 | 官方求值材质形态。fork 让 PMX 模式 3 从已求值的附加 UV 取 RGBA，并为作者开边且会显现的材质保留描边。原 MMD 线宽读取作者的顶点倍率；WebGPU 换图只换底图。[纹样和描边实绘](./performance/model-feature-coverage.md#subtexture-与动态描边) |
| Worker 求值 | fork 拒绝取消或旧代的回写，归还传输缓冲；启动失败可释放占用，回退恢复原绑定姿势。舞台的实时 Bullet 交互仍同步。[回放验证](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) |
| 帧时与诊断 | fork 提供可选的调试快照开关、矩阵传播合并及分段计时；舞台按需采样，不写入私有文件名。见[物理切换](./performance/physics-toggle.md)与[运行时测量](./performance/xr-runtime-performance.md)。 |
| 玩家功能 | 背包、GLB/glTF 物件、衣柜、持物、GPU 裙摆与跨后端续场由舞台实现。它们不随官方 loader 单独发版。 |

## 怎么保持同步

1. `pnpm loader:upstream` 比对 npm 稳定版、tag、tarball 完整性和 `fork/main`。在 **loader 仓库**从 fork 主线合入新 tag，用 npm、锁定的原生制品和回归测试核对扩展；已有官方等价实现的改用官方代码。
2. 在**舞台仓库**更新精确版本、`pnpm-workspace.yaml` 的补丁声明和 `public/mmd/<version>/` 的 Bullet JS/WASM。旧标签页仍依赖的资源按[部署说明](./deployment.md)保留。
3. 从已提交且干净的 fork 检出运行 `pnpm loader:export <fork目录>`，再 `pnpm install`、`pnpm loader:verify`。将生成补丁、`loader-source.json`、锁文件和对应资产一起提交；不手改补丁。
4. 复验受影响路径、全套测试、构建与正常入口的画面，再按[发布流程](./deployment.md)部署同一份制品。每版的实模和制品证据记入[发布记录](./release-history.md)。

[上游 PR 与分支](./three-mmd-loader-upstream.md) · [历史排障、旧基准及发布记录](./three-mmd-loader-history.md)
