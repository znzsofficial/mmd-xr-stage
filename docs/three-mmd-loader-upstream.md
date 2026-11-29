# three-mmd-loader：上游贡献与分支

[takahirox 借鉴清单与投稿顺序](#webgpu-改动投稿建议) · [实现分工](./three-mmd-loader-maintenance.md#角色从加载到绘制) · [历史排障](./three-mmd-loader-history.md)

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

**本轮提交两支，均通过上游 Node 22／24 CI，仍待审阅（2026-11-29 核对）。** 两支都从 `yohawing/three-mmd-loader:develop@6d53bd1` 独立取改动。舞台继续锁 `3259f1b`，合并后等正式 npm 包再按[维护流程](./three-mmd-loader-maintenance.md#怎么保持同步)同步。最新状态以 PR 为准。

- [#53：大骨架容量校验](https://github.com/yohawing/three-mmd-loader/pull/53)，fork `review/webgpu-bone-texture-capacity@e858c46`。从舞台的 r187 规则拓展到 r186；同一个生成 PMX 在两个版本都画出由最高索引骨驱动的面片。r184、普通骨架和设备上限拒绝行为均有对照。[实绘](./performance/model-feature-coverage.md#webgpu-xr-大骨架纹理)
- [#54：JS 位移赋予](https://github.com/yohawing/three-mmd-loader/pull/54)，fork `review/pmx-append-translation@c30e7bd`。修正绑定偏移，关节求解后保留已算出的位移；用公开生成的正负倍率链、本地赋予、骨形态及 IK 对拍随包 WASM。另发现非零帧切轨时的绑定姿势重采问题，独立留待处理。[实测](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)

2026-11-29 核对：[yohawing loader](https://github.com/yohawing/three-mmd-loader/tree/6d53bd1) 的 `main`／`develop` 均为 `6d53bd1`，npm `0.9.1`；[mmd-anim](https://github.com/yohawing/mmd-anim/releases/tag/v0.5.7) 最新正式版为 `0.5.7`。借鉴的实现固定看 [takahirox `21c18d58`](https://github.com/takahirox/three-mmd-loader/tree/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4)（[MIT 许可证](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/LICENSE)）；核对时其主线 `d0bd6bc` 比参考点只改了协作流程。舞台使用 yohawing 的 loader 加自有 fork 补丁，参考实现没有作为运行时依赖引入。

### takahirox 对照与兼容收口

下表记录了已在舞台使用的借鉴项，随 [`1e82e9d`](https://56d6dd0b.mmd-xr-stage.pages.dev) 锁定的 fork `7f9afb7` 发布，现版继续保留。后续若独立投稿，目标是 `yohawing/three-mmd-loader`。提交号用来找源码；`ffba638` 和 `55f30b5` 混有相邻功能，按行取对应改动和用例。

| 项目 | 从哪里参考、现在怎样做 | 独立投稿时的回归 |
|---|---|---|
| 描边从零显现 | 参考 [按当帧显隐和线宽绘制](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/src/effects/MMDOutlineEffect.ts#L58-L95)。fork [`ffba638`](https://github.com/znzsofficial/three-mmd-loader/commit/ffba638) 为作者开边且能被加算形态激活的槽预留描边，之后由已求值的线宽和 alpha 控制绘制。 | `MaterialMorph.test.ts` 已覆盖零宽／零 alpha；带生成 PMX 做 `0 → 0.5 → 1 → 0` 实绘，对照作者关边和隐藏时的深度。原鞋已有[双眼对照](./performance/model-feature-coverage.md#subtexture-与动态描边)。 |
| WebGPU 逐顶点线宽 | 参考 [描边顶点倍率](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/src/effects/MMDOutlineEffect.ts#L27-L41)。fork [`55f30b5`](https://github.com/znzsofficial/three-mmd-loader/commit/55f30b5) 把 `mmdEdgeScale` 乘到现有 TSL 屏幕空间位移；官方 WebGL 已消费该属性。 | 带 `OutlineVertex.test.ts` 和 `0 / 0.5 / 1` 生成夹具；缺属性用 `1`，验全宽对照和混合 SDEF 的描边。[实绘](./performance/model-feature-coverage.md#逐顶点线宽和纹样投影) |
| PMD 原稿兼容 | 参考 [顶点禁边](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/src/loaders/MMDLoader.ts#L632-L640) 和 [PMD IK 步幅换算](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/src/loaders/MMDLoader.ts#L760-L808)。fork [`f20402f`](https://github.com/znzsofficial/three-mmd-loader/commit/f20402f) 解码禁边，按 PMD 的原始步幅 `×4` 装配 JS 求解链。 | `PmdCompatibility.test.ts` 和生成器可一起带上：禁边 `0/1/0` 得倍率 `1/0/1`；同样的 `0.1` 输入，PMD 单步 `0.4 rad`、PMX `0.1 rad`。独立提 PMD 时，WebGL 已可验证禁边；TSL 显示依赖上面的顶点倍率修复。 |
| 模型相对贴图 URL | 参考 [按路径段规范化、转义及保留显式 URI](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/docs/texture-resource-paths.md)。fork [`8ca6b6a`](https://github.com/znzsofficial/three-mmd-loader/commit/8ca6b6a) 让文件名里的空格、Unicode、`#` 正确进入请求。 | 带 `Textures.test.ts`、`ThreeMmdLoader.test.ts` 的生成输入，验字面和转义两种拼法、`textureMap`/自定义 resolver 优先。舞台本地 File 的同包解码别名留在 `assetPaths.ts`。 |
| PMX 位移赋予 | [takahirox 的 grant 对比](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/docs/grants.md) 提供了排查线索。fork [`baea8fb`](https://github.com/znzsofficial/three-mmd-loader/commit/baea8fb) 的实际语义取自现有 [mmd-anim 的位置偏移求值](https://github.com/yohawing/mmd-anim/blob/ea8153c/crates/mmd-anim-runtime/src/runtime/world.rs#L134-L164)：JS 从绑定姿势取增量，IK 后保留已求值的位移。 | 带 `DefaultMmdRuntime.test.ts`；同一 PMX/VMD 在 JS、随包 WASM、合轨与物理热切之间保持受赋予顶点。模型空间的 local grant 语义另议。[实际热切证据](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径) |
| WebGPU SDEF | 参考 [形态之后、材质位移之前的接入和阴影覆写](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/docs/sdef.md)。fork [`b007b6a`](https://github.com/znzsofficial/three-mmd-loader/commit/b007b6a) 在骨架空间处理摆位缩放；[`544610d`](https://github.com/znzsofficial/three-mmd-loader/commit/544610d) 修正 r184 密集 morph 顺序。 | **两提交一起提，先整理独立实绘。** `SdefSkinning.test.ts` 核对着色顺序；用生成混合 BDEF/SDEF 夹具测 r184/r187 的关节、缩放、法线、描边和两种阴影；r187 再验骨纹理。已有[正常投影实绘](./performance/model-feature-coverage.md#webgpu-xr-的-sdef)，专用自阴影需用实际发生 SDEF 变形的投影面复验。 |
| SubTexture 表面与投影 | 参考 [模式 3 用动画后的 UV1 取 RGBA](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/docs/subtexture.md)，表面见 [`ffba638`](https://github.com/znzsofficial/three-mmd-loader/commit/ffba638)，同样遮罩进入投影见 [`55f30b5`](https://github.com/znzsofficial/three-mmd-loader/commit/55f30b5)，按源材质更新与恢复 pass 见 [`8e40937`](https://github.com/znzsofficial/three-mmd-loader/commit/8e40937)。 | **适合提，先核对 UV 依赖，再提投影。** 官方 0.9.1 已有 WebGPU 稀疏附加 UV 写回；WebGL 的绝对 UV 写回见 fork `uv-morphs.ts`。用生成 RGBA 夹具覆盖 VMD、缺图、缺 UV1 和普通乘／加球图，再测同槽半透／透空投影、归零与两种阴影 pass。[现有实绘](./performance/model-feature-coverage.md#逐顶点线宽和纹样投影) |
| Worker 旧回包与失败恢复 | 参考 [丢弃旧结果和故障退路](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/docs/worker-physics-validation.md)。fork [`58cacab`](https://github.com/znzsofficial/three-mmd-loader/commit/58cacab) 对齐有效请求；[`672df61`](https://github.com/znzsofficial/three-mmd-loader/commit/672df61) 补物理 Worker 代次、启动回收和同步绑定姿势。 | 结果校验与故障恢复可分开审。`WorkerMmdRuntime.test.ts`／`WorkerPool.test.ts` 覆盖取消、槽归还、同池隔离和同步接回的姿势；调用方自行给超时信号。调度见下节。[实测](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) |

<a id="有复现适合先开兼容问题"></a>

### 最近三项修复

[正式舞台 `81f38fd`](https://764fbb28.mmd-xr-stage.pages.dev) 锁定 fork `3259f1b`，已含以下三项在 loader 侧的修复。原生 IK 候选仍单独验证。

- **受限 IK 跨 `±π`。** 参考 [takahirox 的单轴角连续性夹具](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/tests/ik.test.ts#L65-L77)。[loader JS](https://github.com/znzsofficial/three-mmd-loader/commit/8a9b0ed) 修复已发布，并[保留旧膝链的求值结果](https://github.com/znzsofficial/three-mmd-loader/commit/3259f1b)。[mmd-anim 原生修复](https://github.com/znzsofficial/mmd-anim/commit/a401dc4)已复编和实测；正式包仍用原 WASM。投稿前先用原版 MMD 核对步幅、末端与停点。[对照记录](./performance/model-feature-coverage.md#受限-ik-与后相位跟骨碰撞)
- **Type 0 刚体与后相位骨。** loader 的预相位输入原先用绑定姿势替换了 `0x1000` 骨。[修复](https://github.com/znzsofficial/three-mmd-loader/commit/5b56d2c)只为跟骨体提供当前动画的独立输入，同一步能推开动态体。若投稿，可先给 loader 上游同一步碰撞复现。原生 mmd-anim 的分相入口已正确处理同一夹具；舞台手柄的坐标适配留游戏。
- **Worker 调度。** [fork `00aa405`](https://github.com/znzsofficial/three-mmd-loader/commit/00aa405)统一了 transfer 和 SAB 的预览、精确帧与物理 tick 顺序。投稿前先讨论积压时的保序及报错边界。舞台实时接触继续用同步 Bullet。[队列与回退对照](./performance/bullet-step-profile.md#bullet-worker-与舞台交互)

**暂缓的对照。** 现有实现已覆盖 PMX 骨／组合／材质／UV 形态、Type 2 回写和固定物理子步。多轴 IK 极端姿势可参考 [takahirox 的用例](https://github.com/takahirox/three-mmd-loader/blob/21c18d58f2d05e28efd8c3caa6c96ec151fc56e4/tests/ik.test.ts#L78-L109)，有实模反例再开。额外阻尼、相连刚体互撞和默认预热会改变作者物理轨迹；光照差异也需同原衣、固定灯光对照。

## 其他候选如何处理

| 项目 | 来源与投稿边界 |
|---|---|
| 大骨架容量校验 | [已提交 #53](https://github.com/yohawing/three-mmd-loader/pull/53)。舞台 fork [`1db47b2`](https://github.com/znzsofficial/three-mmd-loader/commit/1db47b2) 先接 [Three r187 原生骨骼纹理](https://github.com/mrdoob/three.js/blob/r187/src/nodes/accessors/Skinning.js#L49-L87)，投稿版加入 r186 和设备上限的回归。[已有实模证据](./performance/model-feature-coverage.md#webgpu-xr-大骨架纹理) |
| GPU 共享骨矩阵 | **先提交可复现工作量或开设计讨论。** fork [`7f9afb7`](https://github.com/znzsofficial/three-mmd-loader/commit/7f9afb7) 基于 Three 的共享 uniform group，按活网格和渲染上下文共享；舞台显式启用。验证普通查看器、多演员、材质切换、资源释放与旧版／运动向量回退后再谈 loader 采用；通用骨缓冲方案也适合与 Three 讨论。[实测 21 → 1](./performance/quest-harbour-2026-11-28.md#表面与描边共享骨矩阵缓冲) |
| CPU 同步、材质形态、Bullet 空流形 | 官方已随 0.9.1 纳入 [#48](https://github.com/yohawing/three-mmd-loader/pull/48)、[#51](https://github.com/yohawing/three-mmd-loader/pull/51) 和 mmd-anim [#73](https://github.com/yohawing/mmd-anim/pull/73)；#49 已被 #51 接替。早期 [#38](https://github.com/yohawing/three-mmd-loader/pull/38)、[#40](https://github.com/yohawing/three-mmd-loader/pull/40) 同样已合入。 |
| CCD 活跃骨链、刚体中心读取、热切求值器 | 目前留 fork。活跃骨链优化要补新版基准；另两者涉及 API 和生命周期，先讨论有哪些通用调用方。 |
| XR 和玩法集成 | 双眼切片适配、脸部投影、背包 File 匹配、拨衣触觉、托衣 SDEF 回退、首放诊断与生成的 pnpm 补丁留舞台。[实现分工](./three-mmd-loader-maintenance.md#角色从加载到绘制) |

投稿时从最新官方目标分支取对应的源码和回归。在 PR 中链接参考的固定提交，写清规范行为、fork 的适配和还未覆盖的入口；附生成式夹具及去标识的结果。本机原衣、路径和截图留 `local-review/`。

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
