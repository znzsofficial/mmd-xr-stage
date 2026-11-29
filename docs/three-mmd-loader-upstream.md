# three-mmd-loader：上游贡献与分支

[舞台使用的版本](./three-mmd-loader-maintenance.md) · [历史排障](./three-mmd-loader-history.md)

**2026-11-29 核对：**[loader 0.9.1](https://github.com/yohawing/three-mmd-loader/releases/tag/v0.9.1) 同时包含 [#48](https://github.com/yohawing/three-mmd-loader/pull/48)、[#51](https://github.com/yohawing/three-mmd-loader/pull/51) 和随 mmd-anim 0.5.7 发布的 [#73](https://github.com/yohawing/mmd-anim/pull/73)。舞台 fork 合入正式 tag，直接使用上游的材质求值、共享骨架同步和 Bullet 制品。[舞台依赖与保留扩展](./three-mmd-loader-maintenance.md)

## 共享骨架 CPU 去重

2026-11-27 已提交 [yohawing/three-mmd-loader#48](https://github.com/yohawing/three-mmd-loader/pull/48)。目标为官方 `develop`；来源为 `znzsofficial:perf/dedupe-render-palettes-v0.9`。基线 `35e86bc` 已含正式 0.9.0，两个提交分别是可独立运行的基准 `3ca0713`、实现和回归 `4f1c1c0`。PR 只改 CPU 渲染同步；公开接口、原生二进制和依赖锁不变。

同一角色的身体、材质和描边网格可能共用一个 `THREE.Skeleton`。在 35 个网格共用一套 512 骨骨架的基准中，更新调用从 35 次降到 1 次；35 套独立骨架仍各更新一次。

| Three 运行时 | 35 网格／1 骨架，CPU 渲染同步 | 正确性对照 |
|---|---|---|
| r184（上游锁定） | 498.1 → 42.3 µs/tick | 75 项定向用例通过；公开 PMX/VMD 五帧的完整骨架矩阵逐值相同 |
| r187（舞台使用） | 470.8 → 38.2 µs/tick | 同一组 75 项通过；五帧矩阵及回跳一致。修改的运行时源码通过 r187 类型检查 |

这是同步代码的局部耗时。全库换用 r187 类型定义时，基线与候选都会在 `webgpu/material-assembly.ts:267` 遇到相同的 `TS2345`；这项兼容问题未混入 PR。审阅状态和 CI 以 PR 链接为准。

## 材质形态：上游 #51 接替 #49

[#51](https://github.com/yohawing/three-mmd-loader/pull/51) 通过发布 [#52](https://github.com/yohawing/three-mmd-loader/pull/52) 进入 0.9.1。WebGL 和 WebGPU TSL 共用材质求值，覆盖颜色、透明度、高光、描边宽度及底图／球图／toon 系数。发布分支修正了旧 GLSL 探针，[Node 22／24 的渲染 CI](https://github.com/yohawing/three-mmd-loader/actions/runs/46225129053) 已通过。

舞台删除了原 diffuse／edge alpha 求值，保留独立的 UV 形态支持。官方 0.9.1 的描边仍受初始分配限制；fork 后续补齐了[从零显现的描边](./performance/model-feature-coverage.md#subtexture-与动态描边)。

[PR #49](https://github.com/yohawing/three-mmd-loader/pull/49) 从官方 `develop@35e86bc` 单独提交，head 为 `fix/evaluated-material-alpha-v0.9@0d8dc43`。针对 loader 默认 Three.js 材质，在 `model.update` / `updateAsync` 后将已求值的 PMX diffuse／edge alpha 应用到实际材质。上游在 #51 随 0.9.1 发出后关闭 #49；UV 和 #48 不在 #49 的改动中。

用可公开生成的双色 PMX 固定机位，在 Three r184、r187 上分别实绘权重 `0 → 0.5 → 1 → 0`：官方 0.9.0 四帧相同；修后本体和描边依次为不透明、半透明、透明、恢复，背景材质保持不变，末帧 RGBA 与原图逐字节一致。提交分支构建、lint 通过，全套 837 项通过、5 项跳过；上游审阅及 CI 以 PR 链接为准。

## 已合并：Bullet 空接触流形

[mmd-anim #73](https://github.com/yohawing/mmd-anim/pull/73) 于 11 月 29 日合入 `develop`（`c24bea9`），随后进入 mmd-anim `v0.5.7`（`ea8153c`）和 loader `0.9.1`。此前基于 `0.5.5` 复编的候选只改了 Bullet WASM；两种官方入口的 WASM 都与它逐字节一致。取正式包重跑 336 帧实模，双侧接触计数、13 个有序接触与蒙皮取样均一致。[源码构建与双眼对照](./performance/bullet-step-profile.md#第二轮看舞时两只手柄都离开演员)

## WebGPU 改动投稿建议

2026-11-29 核对：官方 `main` 和 `develop` 都在 `6d53bd1`，npm 仍是 `0.9.1`。官方容量校验仍在挂接时按 uniform 容量拒绝大骨架；TSL 路径还没有 SDEF。两项在舞台已上线，投稿不是发布前提。

- **优先提出大骨架容量校验。** [fork `1db47b2`](https://github.com/znzsofficial/three-mmd-loader/commit/1db47b2) 放行能装入 Three r187 骨骼纹理的模型，保留旧版上限校验与原骨编号。改动小，普通 WebGPU 查看器同样受益。下轮若投稿，从最新官方目标分支带上容量边界用例，再用公开生成的 PMX 让实际可见顶点引用超出 uniform 上限的骨，核对普通、大骨架和超设备容量三种情况。[舞台实模证据](./performance/model-feature-coverage.md#webgpu-xr-大骨架纹理)
- **SDEF 值得另提，先补独立的公开绘制回归。** [fork `b007b6a`](https://github.com/znzsofficial/three-mmd-loader/commit/b007b6a) 让 TSL 本体、描边和阴影共享骨架空间变形，[`544610d`](https://github.com/znzsofficial/three-mmd-loader/commit/544610d) 修正 r184 的密集形态顺序，两次改动一起带上。复用生成的混合 SDEF／BDEF 夹具，核对 r184／r187 的形态顺序、摆放比例、法线、描边和投影；r187 另验骨骼纹理。当前普通投影已有实绘，loader 专用自阴影应在公开夹具复验后再写入 PR 结论。可注明 [takahirox 的接入参考](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/docs/sdef.md)。[舞台实绘与约束](./performance/model-feature-coverage.md#webgpu-xr-的-sdef)
- **材质和描边可各自提交。** SubTexture 用生成 RGBA 夹具覆盖 UV 形态、透明投影与普通球图对照；描边覆盖初始零 alpha、归零和 `0 / 0.5 / 1` 顶点倍率。不要提交本机原衣或把两项绑到舞台画风上。[材质实绘](./performance/model-feature-coverage.md#subtexture-与动态描边)
- **Worker 迟到回包适合独立修复。** 测试只需公开生成的模型和两种传输回放；物理回退与交互协议另议。[取消及超时对照](./performance/bullet-step-profile.md#bullet-worker-与舞台交互)
- **舞台适配留在游戏。** 脸部局部投影、GPU 托衣遇到 SDEF 时走 Bullet，以及生成的 pnpm 补丁都留在各自仓库。上游提交使用源码、公开夹具和非具名结果。#48、#51、#73 已发版，无需重提 #49。

## 其他候选如何处理

| 候选 | 处置与依据 |
|---|---|
| 标准／附加 UV | 与透明度分开；投稿前核对普通 Three 几何与 WebGPU 已有稀疏计算，避免在挂载或恢复时重复变形。 |
| CCD 活跃骨链 | 新版求解器已拆分。保留 fork 的实现；投稿前再测新版的矩阵、残差及几乎所有骨链都活跃时的成本。 |
| 物理中心读取、求值器热切换、诊断计时 | 保留 fork。前两项涉及公开 API 与生命周期；宜先讨论通用需求，不把舞台交互或观测接口一并提交。 |
| 旧修复 | [#38](https://github.com/yohawing/three-mmd-loader/pull/38)、[#40](https://github.com/yohawing/three-mmd-loader/pull/40) 已合入。官方 0.9.0 还提供范围接触查询、共享代理几何、r186/r187 自阴影兼容，不重复投稿。 |

### takahirox 对照与兼容收口

核对 `takahirox/three-mmd-loader@d0bd6bc`、`yohawing/three-mmd-loader@6d53bd1` 和正式 mmd-anim 0.5.7。SDEF、SubTexture（含阴影）、动态描边及顶点倍率保留在现用 loader；PMX 骨／组合／材质／UV 求值、Type 2 刚体回写和固定物理步已有现行路径。

- **新增可独立投稿：**PMX 位移赋予与随包 WASM 对齐；PMD 原始禁边和四分之一角步幅；模型相对贴图 URL 编码。各自有生成数据和针对两端的回归，不带舞台背包的包内别名规则。
- **归属：**阴影的源材质和覆写释放、Worker 逻辑与物理实例代次修复属于 loader。共享骨缓冲是原生 Three r187 的显式选项；舞台启用它，保留普通阴影缓冲和老版本默认路径。[Actor 生命周期](./architecture/maintenance.md#清理与验证预算) · [GPU 工作量](./performance/quest-harbour-2026-11-28.md#表面与描边共享骨矩阵缓冲)
- **另立原生兼容验证：**受限 IK 跨 `±π` 可能走反向长弧；带 `0x1000` 的 Type 0 刚体可能不随后相位骨更新。两项在夹具复现，涉及同步和原生求值次序；要同时比较关／开物理、实际步幅或接触后再改。takahirox 的额外阻尼、相连刚体互撞、关节角约定和预热有独立取舍，现有作者轨迹继续沿用正式 Bullet。

## Fork 的工作流与 0.9.1 分支清理（2026-11-29）

loader fork 随上游带入 `Docs` 工作流；fork 未启用 GitHub Pages，第一次运行在上传文档制品后部署报 404。[Node 22／24 的代码 CI](https://github.com/znzsofficial/three-mmd-loader/actions/runs/46227787410)正常。已在 fork 的 Actions 设置禁用 `Docs`，状态由 `gh workflow list --all --repo znzsofficial/three-mmd-loader` 核对。文档仍由上游发布。

- loader fork 删除了 #48 的远端投稿分支 `perf/dedupe-render-palettes-v0.9`（提交在 `main`），以及 #49 的 `fix/evaluated-material-alpha-v0.9`（由 #51 接替，原提交仍在本机和上游 PR 引用）。本机重复的 `sync/stage-0.9.1` 已删除。
- mmd-anim fork 删除了 #73 的远端投稿分支 `perf/skip-empty-bullet-manifolds`，原提交在官方 `v0.5.7`。保留复编对照入口 `verify/bullet-wasm-055-a98bcda`。两个 fork 的默认分支和已有本机工作树保留。

## 分支清理记录（2026-11-27）

清理后保留了三条：`main@c762507` 是舞台来源；`perf/dedupe-render-palettes-v0.9@4f1c1c0` 是 #48 的 head；`codex/release-0.7.0@56a6ba7` 有一个未合入的独有提交，与正式 tag 内容不同，保留追溯。此后新增 #49 的独立 head；两个 PR 审阅期间均保留各自分支。

| 已删除的 fork 远端分支 | 原提交 | 原因 |
|---|---|---|
| `fix/dynamic-with-bone-translation` | `20e1694` | #38 已合入 |
| `fix/bullet-contact-debug-api` | `60e99d7` | #40 已合入 |
| `codex/release-v0.8.1` | `ced11de` | 旧发布准备，提交在主线内 |
| `develop` | `ab0fc79` | fork 的旧开发线停在 v0.8.1，无独有提交；官方 `upstream/develop` 不受影响 |
| `feat/bullet-contact-range-query` | `689d183` | 原提交未按原哈希合并；官方 `7823789` 已提供等价接口，本地保留原分支 |

本地另清理了已合入的两条 `fix/` 分支（#38、#40）以及 `sync/stage-0.8.6`、`sync/v0.8.6-morph-atlas`、`sync/stage-0.9.0`。独立工作树、旧基准分支和标签保留。后续清理仍先核对远端实际 tip、提交可达性、进行中的 PR 和工作树占用。
