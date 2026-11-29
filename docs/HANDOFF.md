# 会话交接｜2026-11-29

**当前正式版：WebGPU 共享演员骨缓冲，修复 PMX／PMD 与贴图兼容。** [正式站](https://mmd-xr-stage.pages.dev) · [WebGPU 海站](https://mmd-xr-stage.pages.dev/?set=seasideTerminus&xrBackend=webgpu) · [`1e82e9d` 固定部署](https://56d6dd0b.mmd-xr-stage.pages.dev) · [发布记录](./release-history.md)。

**本轮已验：**海站首放、再放骨矩阵写入 **21→1**；同一原衣两种比例双眼本体和描边逐像素一致，原衣托衣、切回原 MMD、同一实例续播通过。成品从背包放下含转义贴图的夹具，离场释放共享 GPU 缓冲。1,208 项舞台、57 项工具测试及 [loader Node 22／24 CI](https://github.com/znzsofficial/three-mmd-loader/actions/runs/46252962348)通过。[GPU 对照](./performance/quest-harbour-2026-11-28.md#表面与描边共享骨矩阵缓冲) · [模型兼容](./performance/model-feature-coverage.md#pmx-赋予pmd-顶点禁边和贴图路径)。未测帧时收益与 Quest 实戴。

## 正式站能做什么

- 「服装 → 可撕丝袜」四款各存破口；点「开始撕扯」后，露出的袜面可用近处握持键、徒手捏合或远处射线扳机拉开。两侧及脚面独立贴合，保留原衣遮挡。77 份本机角色版本由 23 份扩到 45 份适配，44 份在原衣下至少有一个同侧射线采样命中。[玩家操作](./gameplay/actor-tools.md) · [实测口径](./performance/actor-tools-regression.md#外置丝袜的裂口与覆盖)。具名矩阵仅在 `local-review/stocking-compat-round/matrix.md`。

- 海站花园修掉店面共面重叠与铺装交叉抢深度，树冠四批按两眼可见范围减量；北台星云保留星核和环边精度，并减少逐片元壳面求交。[成品对照与剩余闪点范围](./performance/scenery-render-work.md#海站花园与小行星北台2026-11-28)。GPU 分段计时已用；r187 的显式 Render Bundles 经命令复现不适配双眼，WebGPU XR multiview 仍未启用。

- WebGPU 首次并行准备布料管线，第二人和同设备再次入场复用；切回此前绘制过的画风可复用绘制对象。实模复切仿终末地由 28 个着色器模块／17 条渲染管线降为 **0／0**。首次画风仍按需编译。`gpuTiming=1` 额外导出首次进入、放置及换画风的分段墙钟。[同脚本放置和切换测量](./performance/README.md#webgpu-首次放置与切画风)

- 新版修复[极端质量尾链离开骨盆](./performance/xr-runtime-performance.md#开物理后尾根离开身体)，以及 WebGPU XR 收起操作页误收搭档。屏幕与模拟 XR 同一 PMX、开物理 6 秒后尾根均稳定，收起搭档面板后手动位置保持、已启动的自动往复继续。[双后端技术栈](./xr-rendering-stack.md)并排列出渲染、求值、布料与按需 GPU 分段计时；[海站双眼画面与开销](./performance/README.md#webgpu-单人播舞)只作桌面结论。

- 16 个布景、13 件背包道具。WebGL 和 WebGPU 可在同一标签页续接 **3 名 PMX 演员＋3 件 GLB/glTF 物件**的布局，保留各自的动作、材质、摆位和舞段时刻。屏幕观看与默认 XR 入口仍用 WebGL。[物件导入](./gameplay/asset-workflow.md#放一件-glb-或-gltf) · [跨后端、换肤、接触和阴影的实绘对照](./webgpu-xr-status.md#混合布局材质与环境的画面对照)
- 海站连接日照喷泉公园、树荫和商店街。同页支持[外置可撕丝袜](./gameplay/actor-tools.md)，WebGPU XR 的演员画风可选原 MMD、仿终末地和[仿卡拉彼丘](./scenery/strinova-render-study.md#在舞台上切换)。
- 现有 [16 种快速体位](./gameplay/pose-and-body-states.md#快速体位)。[半透明搭档](./gameplay/pelvic-attachment.md#选择支架或半透明搭档)可在原位编辑演员，一侧膝盖变化不挪动另一侧撑手。穿衣实模七姿模拟双眼复核，最终成品另经 screen/Bullet 检查；[WebGPU 布料](./performance/gpu-cloth-lab.md#实际解算的内容)减少了采样矩阵上传与 CPU 骨节点访问，未证实整帧或 Quest FPS 上升。[角色工具回归](./performance/actor-tools-regression.md) · [历史 Quest 记录](./performance/quest-floor-dance.md)

## 下次从哪里接

**三项兼容修复：**JS 受限铰链跨 `±π`、后相位 Type 0 同一步接触、Worker 按序求值，已进入舞台候选。复编的原生 IK 同夹具也通过，待有可锁定的正式 WASM 制品；舞台实时手部物理继续同步。[PMX 验收](./performance/model-feature-coverage.md#受限-ik-与后相位跟骨碰撞) · [Worker 验收](./performance/bullet-step-profile.md#bullet-worker-与舞台交互)。

- **画面兼容：**[逐顶点线宽与透明投影](./performance/model-feature-coverage.md#逐顶点线宽和纹样投影)已验最终双眼、WebGL2 和专用自阴影；本机抽样未找到作者使用模式 3 的原衣。原鞋的动态淡入、归零已复跑。
- **继续性能：**海站原衣首放和再放的骨骼写入已从 21 次降到 1 次。恢复计时时再按同机位、原衣与画质量双眼提交后一秒内的最长停顿。舞台仍用同步 Bullet；Worker 已补迟到保护和失败回退，交互协议仍需逐步碰撞及同一步触觉回包。[冷首放](./performance/quest-harbour-2026-11-28.md#表面与描边共享骨矩阵缓冲) · [Worker 对照](./performance/bullet-step-profile.md#bullet-worker-与舞台交互) · [Quest 72 Hz](./performance/README.md#下一轮海站-72-hz)。
- **如果回访丝袜：**在同一原衣演员上只拉一侧，确认真机握持／捏合后有「抓住左袜／右袜」、拉开松手才形成破口。看不清 GPU 活动衣片的遮挡时仍拒绝抓取并说明原因；可关角色物理后重新点「开始撕扯」。

## 场景与复现入口

**纸鸢与海站：**线轴在任一布景均可拿取或交给角色，左右风签跟随持有者；海站长椅另供屏幕空场放飞。独立晴空草坪已移除，`?set=lawn` 按普通无效链接处理。四馆门前共用室外布局，馆内各存摆位，电玩厅二楼可步行到泳池计时台。[路线与布局边界](./scenery/harbour-city.md)。

**重角色开物理播舞：**保留原求解器。手柄离开重角色时可跳过能确认为零的查询，[桌面正反对照与适用范围](./performance/bullet-step-profile.md#第二轮看舞时两只手柄都离开演员)见分测；`local-review/heavy-bullet/` 有原始配对。新头显报告已把查询和角色更新分列。

**两项维护重构已上线。** 旧标签页资源从上版制品生成；已开着的旧页选模后，换成新制品仍能首次进 WebGPU、放置并走星球。WebGPU 房间同步撤销丢失头姿的袜面／摆姿拖动；仍可见的慢帧留在报告中。[范围和玩家验收](./architecture/maintenance.md#清理与验证预算)。搭档面板保持现状。

**准备页：**「观看画质」常显三档和 VR 目标刷新率，「画质细调」仅一层，旧偏好与预设数值维持原样。真机对照使用单项设置；整档切换改变多项，不能用于归因。

**原始证据入口：**[四项优化及双眼还原](./performance/avoidable-work.md)；本机 `local-review/city-polish/` 保留同段形态 A/B、切画风对照、纹理句柄与周边细节设置回放，`local-review/heavy-bullet/` 保留重角色正反顺序 A/B。复工优先复用这些记录；电脑不同功耗档的绝对耗时不混算。

**记录开关：建议暂缓。** 普通记录能留下偶发卡顿，详细 GPU 计时已默认关闭；若需要在 Quest 做“完全不记录”的对照，再评估一个独立于 FPS 显示的采样选项。[开销与重议条件](./performance/viewing-and-diagnostics.md#要不要加记录开关)

玩法候选仍是[按住吐舌、松开恢复](./gameplay/next-actor-tools.md#候选主动表情)或长椅落座；均未开工。旧片场封存等玩家点名。

## Loader 和上游 PR

舞台使用官方 `three-mmd-loader 0.9.1`＋[自有 fork](./three-mmd-loader-maintenance.md) 的生成补丁，匹配 mmd-anim 0.5.7 和 Three r187；loader 开发依赖仍锁 r184。[精确来源与制品摘要](../loader-source.json) · [旧版排障归档](./three-mmd-loader-history.md)

上游 [#48、#51 和 #73](./three-mmd-loader-upstream.md) 已随 0.9.1 接入并替换重叠的 fork 实现。保留独立 UV、求值器热切换、刚体中心读取和 GPU 形态缓存。WebGPU 换图复用上游的颜色与透明度节点。

**投稿建议：**先单提 Three 骨纹理容量校验；借鉴项先提动态描边、逐顶点线宽、PMD 和相对贴图 URL。PMX 位移赋予和 Worker 可独立提，SDEF 与 SubTexture 按各自的公开实绘条件准备。尚未开 PR。[借鉴来源、源码提交和验收表](./three-mmd-loader-upstream.md#takahirox-对照与兼容收口) · [从文件到双眼的实现分工](./three-mmd-loader-maintenance.md#角色从加载到绘制)

## 未排期事项

UV 形态独立评估，CCD 优化在取得新版基准前留在 fork。角色慢帧与模型兼容专项、历史设备回访、恋活卡导入仍按需处理。旧记录中“多人／导入物件未开放”仅适用于早期单角色版本。

[文档索引](./README.md) · [角色画风对照](./scenery/character-toon-references.md) · [较早的完整交接](./handoff-history-2026-11-26.md)。本机私有审图索引：`local-review/README.md`。
