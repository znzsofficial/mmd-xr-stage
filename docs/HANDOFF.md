# 会话交接｜2026-12-02

**当前正式版 [`1d3806a`](https://5f1b67e1.mmd-xr-stage.pages.dev)。** [正式舞台](https://mmd-xr-stage.pages.dev) · [WebGPU 海站](https://mmd-xr-stage.pages.dev/?set=seasideTerminus&xrBackend=webgpu) · [发布记录](./release-history.md#发布记录)。本机 `dist/` 与 `stage-release.local` 是这份制品，入口 `assets/index-BP873AGJ.js`。覆盖前按[发布流程](./deployment.md#从上一版制品生成旧标签页清单)登记固定部署 `5f1b67e1`。

## 当前性能主线

**下一轮回到角色在场后的持续帧率。** 从[海站稳态对照](./performance/README.md#下一轮海站稳态对照)接，先用默认 WebGL 和已知重衣样本复现同一舞段的反复慢帧，普通演员作对照。分开量演员 CPU、Bullet／触觉和双眼 GPU，改动须让同段慢帧反复减少、原衣和接触保持。放置、编译及切换帧另计。

**当前基线。** 正式版已走通海站重角色的两后端同段播舞，WebGPU 接管下摆后留在 Bullet 的作者刚体 **623→348**；这趟只核对工作量，帧时待同档复测。Quest 3S 仍缺[实得 72 Hz 两后端短配对](./performance/next-quest-export.md#海站72-hz-两后端短对照)及 [WebGPU 周边细节单变量对照](./performance/next-quest-export.md#海站长椅72-hz-周边细节对照)；按短测结果决定长测和进程内存回访。

**试过并保留现行路径。** [WebGPU 首放管线与上传重叠](./performance/README.md#冷首帧接续实验)未过首帧像素；[暂停物理休眠](./performance/README.md#画风切换与暂停物理短对照)通过夹具唤醒测试，五组原衣实模对照未减少调用；[长袖近景回访](./performance/gpu-cloth-lab.md#上衣穿过长袖的显示修正)确认短边来自里衬。KTX2、SMAA、Compute 蒙皮、TAAU、Render Bundles 与单遍双眼见[历次取舍](./performance/README.md#当前版本与回访条件)。

**结构和首切已上线。** [续场重试、授权后退出和统一慢帧口径](./architecture/maintenance.md#当前维护顺序)已修；同页退出、续场复用健康渲染器及反序切片的最终双眼通过。[WebGL 首次切画风](./performance/README.md#画风切换与暂停物理短对照)在选定变体准备时保留旧画面，两组桌面对照都缩短了首次出画。当前版未测 Quest。

## 近期已完成

- **WebGPU 放人贴图上传已优化。** [大 PNG 后台准备](./performance/README.md#12-月-2-日大-png-的后台准备)已上线。海站四张 2048² 底图的单张上传调用由约 **27–35 ms 降到 1.0–1.7 ms**，贴图阶段超过 20.83 ms 的回调间隔每趟 **4→0**。桌面模拟双眼基本逐像素一致；从确认到出画的总等待未见稳定缩短。1,228 项舞台＋60 项工具测试、589 个旧 URL 通过。当前版未测 Quest。
- **冷首帧等待已定位。** 双眼绘制约 **1.3 ms**，同步首帧的队列回执约 **546–548 ms**。实绘上下文的 [8 条管线异步对照](./performance/README.md#12-月-2-日冷首帧异步管线对照)把提交后等待降到 **5.5–11.8 ms**，整体等待未稳定改善；正式版保留同步。此前[直接预编译、分帧预建节点](./performance/README.md#12-月-2-日首绘预热试验)也已实测并搁置。
- **上一轮已上线。** 准备页启动台带 13 张空场预览；[三档仿画风](./xr-rendering-stack.md#下一轮画风计划)覆盖屏幕和两种 VR 后端，WebGL 两档复切程序链接 **7／6→0／0**。[长袖局部修正](./performance/gpu-cloth-lab.md#上衣穿过长袖的显示修正)盖回胸前露片，挂臂袖链在 Bullet，腰裙走 GPU；部分边缘仍有几何交线。蓝原浅布试样改善轻微，终末地现有内衬／腕环反光已复核。

## 正式站能做什么

- **放人看舞：**屏幕和默认 VR 用 WebGL；「观看设置」可选 WebGPU XR。同一标签页可续接 3 名演员和 3 件物件，保留摆位和舞段。[导入与背包](./gameplay/asset-workflow.md) · [画质与 VR 操作](./gameplay/vr-controls.md)。
- **逛场景、拿道具：**16 个布景、13 件道具。海站公园通四馆，纸鸢可在各景放飞或交给角色，海站长椅可空场放飞。[地图与路线](./scenery/harbour-city.md) · [道具玩法](./gameplay/README.md)。
- **在场内改角色：**[衣柜和四款可撕丝袜](./gameplay/actor-tools.md)、[16 种快速体位](./gameplay/pose-and-body-states.md#快速体位)、[搭档与互动](./gameplay/pelvic-attachment.md)。画风可选原 MMD、[仿蓝原](./scenery/azur-promilia-render-study.md)、[仿卡拉彼丘](./scenery/strinova-render-study.md#在舞台上切换)和仿终末地。

## Loader 和上游 PR

舞台使用 `three-mmd-loader 0.9.1` 加 fork `e147bf5` 的生成补丁。loader 的后台求值已按序处理；场内拨衣、道具碰撞和手柄触觉仍由同步 Bullet 处理。[依赖与实现分工](./three-mmd-loader-maintenance.md) · [后台求值回放](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) · [原生制品与补丁摘要](../loader-source.json)。

**两支 loader PR 待审阅：**[大骨架容量 #53](https://github.com/yohawing/three-mmd-loader/pull/53) 和[位移赋予 #54](https://github.com/yohawing/three-mmd-loader/pull/54) 都已通过上游 Node 22／24 CI。合入并随正式包发布后，再按常规流程同步舞台。[投稿与测试记录](./three-mmd-loader-upstream.md#webgpu-改动投稿建议)。

**兼容随正常更新复验：**同一角色、同一段能复现突转的动作，开、关物理各播一遍，两边关节都平顺才通过。正式站仍用 0.9.1 随包 WASM；非零帧切到解析轨道的跳位有独立复现。[版本与候选](./three-mmd-loader-maintenance.md#仓库与依赖) · [切轨对照](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)。

**其他未排期：**[主动表情、长椅落座](./gameplay/next-actor-tools.md#候选主动表情)、实时物理 Worker、独立投稿 UV 形态、CCD 优化和[记录开关](./performance/viewing-and-diagnostics.md#要不要加记录开关)。旧片场及恋活卡导入按需回访；[丝袜遮挡与单侧拉撕](./gameplay/actor-tools.md)按实际反馈复查。

[文档索引](./README.md) · [性能与原始数据入口](./performance/README.md) · [旧标签页与失追回归](./architecture/maintenance.md#清理与验证预算) · [历史交接](./handoff-history-2026-11-26.md)。本机审图与回放索引：`local-review/README.md`。
