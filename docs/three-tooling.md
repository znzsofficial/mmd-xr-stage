# 引擎与现成工具的取舍

正式版继续用 Three、`three-mmd-loader` 和同步 Bullet。海站重衣播舞慢帧尚无可直接替换的库：候选必须能接入现有链路、保持原衣与拨衣触觉，并有现场慢帧收益。XR 母星的胶囊由独立的 Rapier 世界驱动，[步进与控制输入同钟](./performance/home-walk.md)。早期行走对照使用 Ecctrl。

| 任务 | 已经在用 | 下一步值得试什么 |
|---|---|---|
| 角色动作、IK、衣物 | `three-mmd-loader` + Bullet。暂停姿态与物理时钟独立 | 优先测现有链路的[等价候选](./performance/README.md#下一轮海站稳态对照)，保留手部碰撞、追踪恢复、缩放和局部轻压。 |
| 慢帧归因 | [原生子步、XR 回调与线程时间](./performance/bullet-step-profile.md#同回调的线程时间与墙钟) | [Perfetto](https://perfetto.dev/) 可读已有 Chromium trace，辅助比较线程执行时间与墙钟。 |
| 布景摆位、门洞和机位 | 布局数据、实际屏幕与 XR 验收；鼠标浏览用 OrbitControls | [Three Editor](https://threejs.org/editor/) 或仅开发用的 [TransformControls](https://threejs.org/docs/#TransformControls) 粗摆，记录位置和旋转，再回舞台验正反向视线、实际门线和摆人落点。无需给玩家安装编辑器。 |
| GLB 加载和减重 | GLTFLoader；ZIP 已用 zip.js | 对自制 GLB 离线使用 [glTF Transform](https://gltf-transform.dev/cli) 的 `inspect`、`validate`、`dedup`、`prune`。先查大贴图和重复资源，有相应解码器再启用 Meshopt、Draco 或 KTX2。不改变用户导入的模型原件。 |
| 大型静态导入场景的射线与碰撞查询 | Three 射线、布景地面与遮挡；平地行走已有实测缓存 | [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) 适合三角面很多的静态网格。先比较建树和更新耗时、射线命中、移除资源。它不负责角色布料或玩家重力。 |
| XR 输入、音乐和材质 | `@react-three/xr` 与本地手柄配置；浏览器 Audio 播单曲；Three 实例化绘制和色调映射 | 输入回归已用 IWER。暂不为一首歌增加音频框架。PMX 自定义材质的亮部在截断前修正，不靠全屏后期找回已剪白的细节。 |

## 什么时候再考虑迁移

[修正蒙皮更新后的旧桌面 A/B](../experiments/mmd-engine-ab/README.md)中，同一角色开物理的 CPU 更新时间，Babylon 比当时的 Three 路径低约 **44%–51%**。这是单眼、软件 WebGL 下的角色更新，未测同条件的 Quest 双眼慢帧。[独立教室实验](../experiments/mmd-engine-ab/quest-classroom.md)验证了单角色播放、暂停用手柄球托衣和撤手回落；逐指手追、追踪恢复、局部轻压和触觉没有达到正式舞台的验证覆盖。

换引擎可以复用准备页、背包中的文件和布局数据、场景尺寸、GLB 与贴图；要重新接 Three／R3F 布景与材质、XR 双眼和进退场、射线与落点、演员骨骼和衣柜、拨衣与同一步触觉。Babylon 教室留作独立性能对照，当前不排迁移。若同一头显、角色、舞段和画质的双眼对照能反复少慢帧，再评估重接成本。其他 MMD loader 的局部实现按[现有借鉴和投稿流程](./three-mmd-loader-upstream.md#takahirox-对照与兼容收口)取用；正式会话保持一套 loader。
