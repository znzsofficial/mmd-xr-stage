# 会话交接｜2026-12-02

**现在可以直接玩。** [正式舞台](https://mmd-xr-stage.pages.dev) · [WebGPU 摄影地台](https://mmd-xr-stage.pages.dev/?set=floor&xrBackend=webgpu) · [`b67d762` 固定部署](https://793d7c44.mmd-xr-stage.pages.dev) · [发布记录](./release-history.md#发布记录)。

**准备页上方选布景和进入，13 个布景带空场静帧。** 背包在桌面右侧、手机入口下方；设备、画质和音乐收进「观看设置」。屏幕、默认 WebGL VR 和可选 WebGPU XR 都能按演员切换三个仿画风。Quest 实戴待测。

## 下次从哪里接

**长袖穿插：**[局部修正](./performance/gpu-cloth-lab.md#上衣穿过长袖的显示修正)已盖回抬手过胸时露出的上衣，挂臂袖链留在 Bullet，腰裙继续由 GPU 求解。局部仍有几何交线；有对照再按外袖、里衬和饰边分别核对。三档[画风](./xr-rendering-stack.md#下一轮画风计划)已上线：蓝原浅布法线试样改善轻微，终末地现有腕环与内衬反光实绘通过，两项沿用现有衣料着色。

**海站 WebGPU 稳态：**桌面同档 ABBA 的 9,861 个回调未见持续慢帧，暂不改画质或求解精度。WebGL 仿蓝原定格切档帧时未见重复退化。若需确认玩家看到的后端差距，优先 Quest 的同机位、原 MMD、实际 72 Hz 短配对；首绘与周边细节另计。[稳态对照](./performance/README.md#下一轮海站稳态对照)

**WebGL 画风复切**已按在场实例复用程序，两档复切链接 **7／6→0／0**。**WebGPU 放人**已上线[大 PNG 后台准备](./performance/README.md#12-月-2-日大-png-的后台准备)，海站样本贴图阶段超 20.83 ms 的间隔每趟 **4→0**；[冷首帧队列](./performance/README.md#12-月-2-日放人贴图与队列分账)仍有约半秒的浏览器 GPU 进程命令处理。上一轮[首绘预热](./performance/README.md#12-月-2-日首绘预热试验)两种都未采用。

- **下一项玩法仍待选：**底层按可复现问题维护；[主动表情、长椅落座](./gameplay/next-actor-tools.md#候选主动表情)均未开工。
- **兼容随正常更新复验：**同一角色、同一段能复现突转的动作，开、关物理各播一遍，两边关节都平顺才通过。原生修复已在本机验证，正式站仍用 0.9.1 随包 WASM。非零帧切换到解析轨道造成的跳位已有独立复现。[版本与候选](./three-mmd-loader-maintenance.md#仓库与依赖) · [切轨对照](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)。
- **如回访丝袜：**用同一原衣只拉一侧，看到「抓住左袜／右袜」后拉开、松手才应形成破口。[遮挡提示与操作](./gameplay/actor-tools.md)。

## 正式站能做什么

- **放人看舞：**屏幕和默认 VR 用 WebGL；可选 WebGPU XR。同一标签页可续接 3 名演员和 3 件物件，保留摆位和舞段。[导入与背包](./gameplay/asset-workflow.md) · [画质与 VR 操作](./gameplay/vr-controls.md)。
- **逛场景、拿道具：**16 个布景、13 件道具。海站公园通四馆，纸鸢可在各景放飞或交给角色，海站长椅可空场放飞。[地图与路线](./scenery/harbour-city.md) · [道具玩法](./gameplay/README.md)。
- **在场内改角色：**[衣柜和四款可撕丝袜](./gameplay/actor-tools.md)、[16 种快速体位](./gameplay/pose-and-body-states.md#快速体位)、[搭档与互动](./gameplay/pelvic-attachment.md)。画风可选原 MMD、[仿蓝原](./scenery/azur-promilia-render-study.md)、[仿卡拉彼丘](./scenery/strinova-render-study.md#在舞台上切换)和仿终末地。

## Loader 和上游 PR

舞台使用 `three-mmd-loader 0.9.1` 加 fork `e147bf5` 的生成补丁。loader 的后台求值已按序处理；场内拨衣、道具碰撞和手柄触觉仍由同步 Bullet 处理。[依赖与实现分工](./three-mmd-loader-maintenance.md) · [后台求值回放](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) · [原生制品与补丁摘要](../loader-source.json)。

**两支 loader PR 待审阅：**[大骨架容量 #53](https://github.com/yohawing/three-mmd-loader/pull/53) 和[位移赋予 #54](https://github.com/yohawing/three-mmd-loader/pull/54) 都已通过上游 Node 22／24 CI。合入并随正式包发布后，再按常规流程同步舞台。[投稿与测试记录](./three-mmd-loader-upstream.md#webgpu-改动投稿建议)。

## 未排期事项

KTX2、SMAA／TAAU、Compute 蒙皮和暂停物理休眠均未排期。大改求解器、Worker 接管实时交互、改变默认物理或灯光表现，等到有可复现的问题再评估。独立投稿 UV 形态、CCD 优化和[记录开关](./performance/viewing-and-diagnostics.md#要不要加记录开关)均未排期；旧片场及恋活卡导入按需回访。

[文档索引](./README.md) · [性能与原始数据入口](./performance/README.md) · [旧标签页与失追回归](./architecture/maintenance.md#清理与验证预算) · [历史交接](./handoff-history-2026-11-26.md)。本机审图与回放索引：`local-review/README.md`。
