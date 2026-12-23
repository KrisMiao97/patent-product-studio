# 分件建模、离线查看和视频导出

## 增量交接

在新的工作目录制作。用户要求 `index.html` 时用 `python scripts/new_project.py "工作稿" --product "产品名称" --keep-index`；已有目标目录留到同步时更新。首次能打开并查看本次产品内容时，立即运行 `python scripts/sync_delivery.py "工作稿" "./output/"`（目标换成约定路径）。从返回的 `entry` 实际打开首页；有独立依据页时点验往返。同步按相对路径更新同名文件，只清理目标根目录中冲突的旧主入口，保留其余文件。

随即在工作稿写入第一版交付说明并同步到目标目录，列出已有文件原名、已执行的检查及结果、未完成项和原因。用户指定 Markdown 名称或回应格式时按要求填写。每次导出、严格验收或遇阻后，更新同一份说明并再次同步。说明只报告实际结果。正式打包使用仅含约定分发文件的目录，按[最终包验收](#最终包验收)复核该目录；目标内原有的私人笔记等留在原处。

## 新产品从哪里改

在新建的工作目录中制作，保留技能安装目录中的模板。新项目中生成的 `产品名称-三维图解.html`、`studio.css`、`viewer.js` 和本地 Three.js 负责界面、相机、拆解进度和资料卡。打开 `product.js`，用产品自己的资料替换以下内容：

| 区域 | 用途 |
| --- | --- |
| title、category、precision | 具体型号、观察对象、几何和运动的精度声明 |
| sources、parts[].notes | 稳定的来源编号、链接、部件陈述标签及其在原文中的位置 |
| build(THREE) | 构建真实独立的网格或装配组。根节点用于控制相机，子组用 userData.part 与部件 ID 对应 |
| 返回的 pose(mode, progress) | 输入整机、拆解或原理模式与 0 至 1 的进度。每次从参数算出所有相关位姿、可见性和剖面状态，使倒拖和跳帧可复现 |
| camera | target 是观察中心，span 是相机可视高度的基准，yaw 和 pitch 为弧度。按实际场景调节展开后的居中和留白 |
| modes、duration、chapters | 给观众的问题、总时长（秒）和每段镜头。每段写清从什么状态变成什么状态，第一段从 0 秒开始 |

在 build(T) 顶部定义 DIM，记录统一单位、世界上轴、前方和手性。外壳、转轴、通路和出口共享装配锚点。气流与零件挂在不同父组时，用 localToWorld 或 worldToLocal 转换一次，再核对起点、终点和方向。对转动件把局部坐标原点放在轴线上，对推杆、抽屉和活塞保留各自行程方向。先做初态和终态，再查中间帧是否穿模。必要时为产品单独建剖面、显隐外壳、受力或流向示意，用原理模式的同一个进度驱动；通用合页另附剖视演示。对多个自由度或传动关系，可用一个父级状态求各部件位置。真实拆卸与仅为展示而分离的动作在说明里写清楚。

已有自制网页可以保留自己的外观和控件。视频模式用同一份模型，访问主页面并附上 `?film=1` 查询参数时公开 `window.productStudio = {duration, renderAt(seconds)}`。renderAt 应可跳到任意时刻；异步模型或字体载入后再设置该对象。返回 Promise 也可。请从可信的本地项目导出。

## 棚拍外壳与导览

新建单品默认启用 `studio: true`。缺省、`false` 或 `{enabled:false}` 沿用旧光照。棚拍离线生成软箱反射，失败时重建渲染器并回退。检查 `inspect().renderPath` 的 `studio`、`legacy` 或 `fallback`。用 `studio.shadows:false` 关投影，`shadowSize` 覆写交互 2048 或成片 1024。用 `ground:false` 关地面，或用 `ground:{offset,spread,shadowOpacity,contactOpacity}` 微调。

仅在 `build(T)` 内调用 `StudioStage`，因为依据页也会加载 `product.js`。可用 `createStudioEnvironment(T,renderer)` 取得 `texture/dispose`，用 `makeCanvasTexture(T,w,h,draw,{colorSpace,repeat,anisotropy})`、`createCastMetalBumpTexture(T,{seed})` 生成贴图。材质用 `materialPreset(T,name,overrides)` 或 `createMaterialPresets(T,按名称覆写)`，名称为 `clearcoat`、`glass`、`castAluminum`、`machinedAlloy`、`chrome`、`copper`、`rubber`、`plastic`、`glossyPipe`。`setShadowFlags(group,cast,receive)` 跳过透明投影。

`build(T)` 返回 `setShellMode/getShellMode` 即启用外壳按钮。可用 `StudioStage.createShellController(T,group,{initialMode,opacity})`，它另有 `setShellOpacityScale/getShellOpacityScale`、`shellParts` 及 `dispose`。也可自定义并用 `shellParts` 或 `getShellParts()` 登记部件 ID。按钮循环 `translucent → solid → hidden`，进入原理时默认透视，离开时恢复先前状态，文案可用 `shellLabels` 覆写。验收逐姿态检查登记外壳能以实体参与测量。

`studies[].tier` 和 `parts[].group` 按连续段分组。观察点可用 `section`、`shellMode` 和 `[yaw,pitch,zoom,targetY?,targetZ?]`，镜头支持 `targetZ` 和 `shellMode`。实现 `build(T).setFocus(id)` 后才能给观察点、镜头和截图指定焦点，传 `null` 清除。截图选项为 `--shell-mode`、`--target-z`、`--focus`，批量键为 `shellMode`、`targetZ`、`focus`。隐藏、剖视或过滤后的截图审计标为 `view-subset`。驱动、装配与外壳验收要求实体网格完整绘制，各顶点须参与世界空间非退化面，矛盾回执或缺测会被拦截。

## 通用单产品如何共用技术结论和阅读清单

同一结论用于部件、观察点和影片时，放入 `PRODUCT.facts`。编号形如 `fact.inlet-slope`，独立于部件与来源编号；改正文或依据时保留 ID、递增 revision，并保留当次项目版本。生产单品项目设 requireChapterFacts: true，技术镜头须关联 fact。纯串场可用 editorial: true，且不登记技术资料或附图。旧项目未启用该字段时仍可内联。单条引用只写 `fact` 和各自的镜头或导航字段；若与内联正文、来源或限制重复，模板会报错。权项引用记录所读文本的文献号、种类代码、公开日期和权项号。附图逐张填观察方向；不涉及左右的原图可填“局部示意，无固定视角”。从产品坐标说明图上左右，必要时把剖视或后视的转换写进正文。

```js
// sources 里登记对应 id、带文献号的 label 和原文 url。
facts: [{
  id:'fact.inlet-slope', revision:1, status:'专利实施例',
  text:'从出料端正视，斜面向右侧的槽口降低。',
  refs:[{id:'inlet',kind:'附图',where:'图 5B，107、109',view:'正视，出料端朝观察者'}],
  scope:'FS3 系列实施例，FS301 装机细节待核。'
}],
// 部件 notes: [{fact:'fact.inlet-slope'}]
// 在 studies 和 chapters 的对应条目中也填 fact:'fact.inlet-slope'
searchScope:'美国 FS3 系列标示，定向核对顶部加料部件；截止 2026-11-20。',
readings:[{number:'US12721362B2',source:'inlet',date:'2026-11-20',depth:'定向核读',
  match:'厂家标示为 FS3 系列，具体装机待核。',used:true,use:'顶部加料观察点和对应影片镜头'}]
```

按[建模前两栏自检](evidence.md#建模前选题与候选比选)拆开事实和演示补充。原理分镜或观察点以及解释驱动原理的各模式镜头使用自身的 `fact`，其 `text` 和 `refs` 登记依据明确支持的结论。新单品的每条原理结论填写 `assumed`。换设定后答案仍成立时填 `assumed: []`，次要简化放在 `limit`。会改变答案的演示假设逐项写入 `assumed: ['具体说明']`，便于定位需要处理的缺口。调整题目和画面后再回填。仅交代位置的串场可用整机模式，技术分镜即使停在静态工作位也须绑定结论。

`产品名称-图解依据.html` 是通用单机模板的离线核对页，与网页和成片共用 product.js。各处按需显示结论、证据类别、出处、观察方向和示意范围。来源链接可联网回查。独立验收文档可链接 `产品名称-图解依据.html#fact.inlet-slope`，另记实测图和判定。换用自制界面或双栏模板时，沿用同一 ID 和资料，不需要移植本页的界面。

## 驱动连接与拍摄

在标准单品 `product.js` 的 `JSON.parse(String.raw` 区块内用 JSON 维护声明，几何与动作放在随后的 `build(T)`。保留模板的区块边界，文字中的反引号和插值起始符用 JSON Unicode 转义表示。静态校验读取该区块中的 JSON，浏览器通过同一段 JSON 构建项目。自定义历史脚本可沿用浏览器路径。用 `resources` 数组登记由代码生成的本地资源路径，路径相对主页面。

所有解释驱动关系的分镜、观察点加 `"drive": true`，也可在它们共同绑定的技术结论上标记一次。新单品为相应结论登记 `driveConnections`，每条含 `fact`、核验 `mode`、实际接合区间 `from`/`to`（0 到 1）、模型单位容差 `tolerance` 和两个 `ends`。每个端点各有 `driver` 与 `joint`，例如 `{"driver":{"object":"rod","point":[0,0.5,0]},"joint":{"object":"flap-eye","point":[0,0,0]}}`。两侧的物体名称对应实际网格或对象的唯一 Three.js `name`，点为其局部坐标。支承件、受动件各自定义铰点。每次更新姿态后，将两个铰点用 `localToWorld` 转到世界坐标，再用 `worldToLocal` 转到驱动件父组生成杆的位置与朝向。不要分别手填两份装配偏移。

验收从实际驱动件和独立关节对象重新测两端距离，接合行程等距取 101 个姿态，固定姿态取一次。发现部件不可见、锚点无法定位或端距超过容差时拦截。原理镜头与观察点的接合测量覆盖镜头实际行程。多段接合分别登记，爆炸图有意分离的阶段注明原连接位置和拆开方向。按[粗模核验](rough-model.md#驱动件与铰点)复核原图、关键帧及中间行程。

核心运动件远小于整机时，整机镜头交代位置后，推进到运动件、转轴与驱动件的局部。同一动作按讲解重点选角度，关键点被遮挡时换角度或增加可见的连接镜头。目视查看成片和 `切点对比.png`，确认核心动作清楚、传动端点可辨。

## 装配示意与实际操作

给拆装镜头的事实条目填写 `purpose`。使用“实机操作”须有匹配型号的手册来源（`refs[].kind:'型号手册'`，定位版次和页或步骤），并填 `conditions` 写清开始条件。将该步骤适用的排空、断电、冷却、泄压、专用工具等要求随镜头呈现；按手册还原动作、顺序和方向。没有对应手册时采用“装配示意”。该模式用 `limit` 写明为何平移、分离或放大，以及与手册操作的已知区别。若观众可能模仿取件，也把适用前提放进该段。交付前从中段跳入，核对画面、字幕、方向、前提和正文一致。

## 把专利依据带进镜头

关键镜头先让观众找到动作部件，再对准它和相邻界面。附图保留原始编号和引线。用画面字幕区分专利实施例、厂家已确认的行为和模型中的示意。可参考爱乐压图 2 的密封件 12、空气 20 和液体 5。说明书具体实施方式解释空气加压的过程，模型中的压缩幅度与流速为示意。没有对应图时在镜头的 source 写明段落或权项，把未知结构留空。

每张图片入镜前打开核对图面印刷图号、引线编号和观察方向。保留可读的原号与相邻结构。文件名可用文献号和经实读核对的图号，禁止按抓取顺序猜测。用 1600×900 成片看原号能否读清，必要时裁剪原图并附原页定位。

单品镜头的 `pitch`、`zoom`、`targetY`、`targetZ` 支持标量或起止值，缺省回到默认。用 `cut:true` 硬切，否则从上一镜缓动并沿最短圆弧转向。动作进度倒退须写 `rewind:true`。跨模式转场淡出再淡入，`transition` 可交代换面或回装。`section` 默认关闭，开启须有模型支持。附图按绝对时间淡入淡出。

## 可运行环境

- 制作起点需要 Python 3.9+ 标准库。成品网页需要支持 WebGL 的现代浏览器。渲染引擎和许可证随包提供，双击项目里以“三维图解”或“三维对比图解”结尾的 HTML 文件 即可离线查看；点击外部来源时才需联网。
- 导出器适配 Node.js 18+、Playwright 的 Chromium 浏览器和提供 libx264 的 FFmpeg。若已安装，可从项目工作目录启动，或用 `PLAYWRIGHT_MODULE` 指向该模块的绝对路径、`CHROMIUM` 指向 Chrome/Chromium 可执行文件、`FFMPEG` 指向 ffmpeg 可执行文件。Playwright 自带的 Chromium 已安装时可省略 CHROMIUM。
- 输出目录应已存在并支持同卷硬链接。目标采用新文件名，编码和整片解码通过后才提交成品；已有文件会保留。网页和教学资料可在缺少视频工具时单独使用。

复用已有 Playwright 和浏览器并检查 WebGL。自动探测从 PATH 至常见安装目录核验 FFmpeg 编解码能力。显式设置 `FFMPEG` 时只查指定项。未经同意禁止下载 Chromium。

| 可用环境 | 可运行的检查 | 交付口径 |
| --- | --- | --- |
| 浏览器及 FFmpeg 可用 | 截图、网页、几何、解码和视觉复核 | 按约定交付并分别记录结果 |
| 浏览器可用，缺 FFmpeg | 截图、几何和网页照常验 | 约定含 MP4 且还未生成时写「部分交付」。已有 MP4 和登记照实保留，按实际解码结果记录 |
| 缺 Playwright 或浏览器无法启动 | 纯 Node 静态检查。已有 MP4 且 FFmpeg 可用时继续解码 | 明列 WebGL、交互、驱动连接和动作画面未验证。可双击离线主页面手动试转和拆解 |

使用现成浏览器时可在工具工作目录安装 `npm install --no-save playwright-core`，设置 `PLAYWRIGHT_MODULE` 为该模块目录并以 `CHROMIUM` 指向现有 Chrome 或 Edge 的可执行文件。这一步无需下载浏览器。设置 `FFMPEG` 为已有可执行文件路径。浏览器能够启动后若项目报错，保留网页层失败及错误原文。

约定含 MP4 但缺完整版 FFmpeg 时，跳过导片，沿用原范围验收并按「部分交付」同步离线交互网页，可在页面内播放、暂停、切换观察点。浏览器可用时，用 `snapshot.cjs` 补附章节 PNG（单品用 `mode`/`progress`，双栏用 `time`，批量用 `--spec` 与 `--out-dir`）。交付说明写明缺片原因及安装命令（macOS `brew install ffmpeg`，Windows `winget install Gyan.FFmpeg`）。系统录屏可留样，不抵正式成片。无浏览器时用 `--static-only`，不承诺本机播放、录屏或 PNG。仅当用户主动改选「只做网页」才改锁，另取无 MP4、无影片登记目录，用 `--web-only --final` 验收后打包。另有验收失败一并记录。

## 导出及复核

仅在使用者本次明确选择动画后运行。以下命令从技能目录运行；路径按实际位置替换。第二条只导出指定时间段，适合先看剖视镜头。

```console
node scripts/render.cjs "产品图解/产品名称-三维图解.html" "产品图解/产品名称-工作原理.mp4"
node scripts/render.cjs "产品图解/产品名称-三维图解.html" "产品图解/镜头抽查.mp4" --start 3 --end 6 --fps 20 --width 960 --height 540
```

完整成片输出到网页同一目录并通过解码后，刷新网页即可看到该片播放入口。片段抽查、失败导出和外部目录的文件不会登记为本项目的完整成片。

默认 1600 × 900、25 帧/秒。时长从产品自身镜头读取，画面文字来自该项目。导出器逐帧调用同一个场景，生成 H.264、4:2:0、无声 MP4。需要旁白时按用户要求另行制作并核对时序。首次换产品要用断网环境测试初次载入，拖动工作进度往返同一时刻，比较相应状态，再看导出成片的关键帧。尺寸和编码核验只说明文件可用，产品机构仍需回到来源核对。

## 复现爱乐压样例

用 `--example aeropress` 新建目录。新建项目仅含网页与离线资源。选择动画时可用同一导出器重制 42 秒成片，约 26 秒可看到密封端和图 2。依次核对整机、分解、滤纸位置、压滤和推出粉饼，参考[产品证据](evidence.md)。新项目的合页教学夹具用于检查通用工作流和转轴行为。
## 机械基础件、引线和剖切

生成的网页在产品配置前加载本地 `parts-lib.js`。把当前的 `THREE` 作为每个构件方法的首参。构件返回 `THREE.Group`，可设 `group.userData.part`，再移到实际安装位置。以下造型用于图解，尺寸和连接关系应按来源设定。

| API | 局部基准与参数 |
| --- | --- |
| `StudioParts.latheShell(T, profile, opts)` | 绕 Y 轴回转。轮廓点为 `[半径,Y]` 或 `Vector2`。默认整圈、64 段。用弧度指定 `thetaStart` 与 `thetaLength`，例如 `Math.PI` 保留半圈。轮廓是否封口由轮廓点决定 |
| `StudioParts.sealRing(T, opts)` | 环中心在原点，轴为 Y。`radius` 是环的中心线半径，`tube` 是圆截面半径。可用 `lip` 增加径向唇边，并设置 `radialSegments` 与 `tubularSegments` |
| `StudioParts.coilSpring(T, opts)` | 弹簧中心线从 Y=0 到 `height`，按 `radius`、`wireRadius` 和 `turns` 构造。用 `setHeight(h)` 指定高度，或用 `setCompression(t)` 从初始高度缩到约为圈数乘钢丝直径的示意值 |
| `StudioParts.bayonetLock(T, opts)` | Y=0 为底面，`height` 为环高。以 `radius` 为外环半径，等间距分布 `lugs` 个卡爪。`lugAngle` 用弧度，`depth` 同时控制环厚和卡爪径向伸出 |
| `StudioParts.snapClip(T, opts)` | 固定端在 Y=0，悬臂沿 +Y，宽度沿 X，厚度及 `hookDepth` 沿 Z，钩朝 +Z |
| `StudioParts.valveFlap(T, opts)` | 闭合时在 XZ 平面，膜片以 `petals` 等分，外缘为示意转轴。用 `setOpen(t)` 让阀瓣向 +Y 抬起 |
| `StudioParts.spurGear(T, opts)` | 绕 Y 轴，齿宽 `thickness` 以 Y=0 居中。节圆半径为 `module * teeth / 2`（齿数 6 至 256），同模数外啮合轮的中心距取两节圆半径之和。一个齿的中心朝 +X。`boreRadius` 默认为 0，填正值打通两端。可同时给定 `hubRadius` 与 `hubHeight`，轮毂从齿轮的 +Y 端面伸出。示意齿形的侧隙和相位须随配对复核，齿廓用于教学图解 |
| `StudioParts.guideSlot(T, opts)` | 槽道中心线沿 X，X=Z=0 为槽道中点，内底面为 Y=0。`length`、`width` 是 X、Z 外尺寸，`depth` 是从内底到槽口的高度。底和壁使用相同的 `wallThickness`。默认两端通开，`closedEnds: true` 时两端各占一壁厚 |
| `StudioParts.threadedBolt(T, opts)` | 头部承压面为 Y=0，杆部沿 +Y 延伸 `length`，头部沿 −Y 延伸 `headHeight`。`shaftRadius` 为杆半径，`headRadius` 为头部外接圆半径。`hexHead` 默认开启，关闭后为圆头。`threadRings` 默认为 0，填整数可画环形螺纹示意。可用 `nutOffset` 指定六角螺母中心的 Y 坐标，螺母厚度为 `headHeight` 且须落在杆长以内 |
| `StudioParts.flexTube(T, opts)` | 截面沿 `points` 给出的三维中心线移动。接受 `[x,y,z]`／`Vector3` 点列或本地 `THREE.Curve`，三点及以上的点列按 Catmull–Rom 曲线插值。`outerRadius` 为外半径，`innerRadius` 默认为 0 并封实两端，填正值形成贯通管腔。`tubularSegments` 和 `radialSegments` 分别控制纵向和周向细分，紧弯处需回看截面 |
| `StudioParts.flowArrow(T, opts)` | `points` 是三维点数组或本地 Three.js 曲线。尖端位于路径末点。可设箭杆半径、`headRadius`、`headLength`、颜色和透明度 |

`setCompression(t)`、`setOpen(t)` 使用 0 至 1 的进度。相同输入可反复跳转。长度需要有限且为正，段数用整数，零唇边代表普通 O 型圈。具备 `material` 选项的构件可借用已有材质。用 `StudioParts.disposeGroup(group)` 释放自己拥有的几何与材料，它会去重并跳过上述借用材质。被其他模型共用的几何或外部贴图由创建者管理。

单品的 `pose(mode, progress)` 可返回 `{pins: [['标注文字', [x,y,z]]]}`，也可提供 `built.getPins(mode, progress)`。两处均提供时以当前 `pose()` 返回的标注为准，坐标填写世界坐标。页面用相机投影并在像素空间避让与隐藏越界标注。

在 `PRODUCT` 填 `supportsSection: true`，或让 `build()` 返回 `setSection(on)`，即可启用剖视按钮和 `productStudio.inspect({section:true})`。仅声明支持时，页面默认用法向 +X、经过原点的局部裁剪面，可用 `PRODUCT.sectionPlane = {normal:[1,0,0], constant:0}` 调整。自定义模型可实现以下逻辑。剖切用于观察内部，开放断面需要时另建有事实依据的几何。

```js
const section = StudioParts.createSectionPlane(THREE, {normal:[1,0,0], constant:0});
section.applyTo(housingGroup).setEnabled(false);
// 在 build() 的返回对象中
setSection(on) { section.setEnabled(on); }
```

`applyTo()` 也接受材质或材质数组，只应传入需要一起剖切的对象。控制器保留材质上的其它裁剪面。`setOffset(d)` 把平面移至沿单位法线距离原点为 `d` 的位置。自行创建渲染器时需设置 `renderer.localClippingEnabled = true`。

在模型就位后可调用 `productStudio.audit()`，或用 `productStudio.inspect({mode:'work', progress:0.5, audit:true})` 同时取得姿态与检查结果。技术配置可用 `PRODUCT.allowedContacts` 登记正常配合，或通过 `auditOptions: {minDepth, minVolume}` 按项目坐标单位给出显著阈值。判断口径和命令见[关键结构粗模验收](rough-model.md)。

## 装配界面与退出路径

新版单品的 `PRODUCT.assemblyRelations` 登记可测装配关系。每项填写唯一 `id`、`type`、`mode`、`from`、`to`、`axis`（世界轴 `x`、`y` 或 `z`）、`direction`（沿轴正向 `1` 或反向 `-1`）、两个实际对象组成的 `objects`（唯一网格名，端面接触也可用部件 ID），以及以模型单位计的正数 `tolerance`。分镜与观察点通过 `relations` 引用相应 ID。测量区间覆盖对应镜头的往返范围，区间有长度时取含两端的 101 个姿态。为讲解定容差时同时考虑示意尺寸、网格细分和足以改变观众结论的差异。

| 类型 | `objects` 顺序和方向 | 量测 |
| --- | --- | --- |
| `end-face-contact` | 接触件、目标面。方向从前者指向后者。 | 从可见的普通子网格取真实端面。在有投影交集的端面中取最接近的一对，带符号轴向间隙的绝对值须在容差内。需要每个界面都接触时，逐对声明。 |
| `axial-exit` | 圆轴、同轴孔所在网格。方向为带孔件相对圆轴的退出方向。 | 从实际网格估计孔径和轴的径向包络。检查重合段的径向间隙、退出前的横移或逆行，以及终态是否越过指定轴端。 |

工作镜头或观察点明确讲接触、刮除、刮污、压紧或贴合时，严格验收要求绑定覆盖相应行程的 `end-face-contact`。`geometryReview` 可补充镜头核对说明。需要核对放射阵列时，在 `assemblyRelations` 增加 `radial-ribs`，填写 `part`、部件局部 XZ 的 `centers: [[x,z], …]`、`minRibsPerCenter` 和 `angleTolerance`（度，至多 30）。检查逐个测刮筋水平长轴并归到最近中心。工作镜头明确讲刮板放射或圆周阵列时，严格验收要求为该镜头绑定这项测量。

随动件挂在共同运动的父组上。见起步模板 `pivotAt(group,center)` 和 `bindPin(label,object,localPoint,partId)`。Pin 第三项填所属部件 ID，第四项可用 `{mesh, tolerance}` 将范围收紧到件内唯一网格。缺归属记为 `pinUnbound`。普通诊断只提示，单品 `--final` 拦截，姿态和标注名称见 `pinIssues`。容差默认取包围盒对角线 2%，最大 5%，单位和模型一致。严格验收取整机初态，以及拆解和工作模式的进度 0、0.25、0.5、0.75、1，检查漂移、假凹腔和异常脱件。干涉候选保存在关键帧统计中，最终验收要求处理候选重叠。工作镜头的接触测量另按声明区间采样。可见部件对的有上限豁免自最短边的半边长起告警，达到最短边长度时严格模式拦截。同一部件中的共轴假凹腔可用 `mesh.userData.cavityRole` 标出 `floor` 和 `rim`，也识别旧项目同名前缀的 `-hole` 和 `-ring`。旧包可用普通命令做诊断。

`StudioParts.extrudeCavity(T, outerPts, holePtsList, depth, wallHeight, {material})` 用 XZ 闭合轮廓建实体盘底与开口腔壁。盘底上表面在 Y=0，`depth` 是底厚，`wallHeight` 是腔沿高度。单圆、跑道或连通双圆各用一道连续内轮廓，互不相交的腔各填一道轮廓。`radialRibs` 的角度从局部 +X 起算，`tilt` 用弧度。`rampPlate` 的前端为 +Z。`notchedBox` 用 `notch: {width, height}` 在右上角做沿深度贯通的缺口。

## 最终包验收

几何、标注、镜头依次验完后，在项目根的 `delivery.json` 留下简短记录。`--keep-index` 生成的草稿已登记 `entry` 和用于核验其余文件名前缀的 `productName`，保留这两个字段并填写实际证据。空证据不能通过严格验收。实际文件路径以包内相对路径填写，JSON 内路径可用正斜杠；格式如下。

```json
{
  "schema": 1,
  "entry": "产品名-三维图解.html",
  "evidence": [
    {"goal": "看清风嘴与安装环接合", "file": "figures/装回证据.png", "source": "成片 25.8 秒", "result": "两件轮廓与接合面可辨"}
  ],
  "shots": [
    {"id": "reattach", "from": 21, "to": 29, "parts": ["nozzle", "magnet-ring"], "margin": 8, "checkpoints": [25.8]}
  ]
}
```

`shots` 可省略，双栏可按影片登记键填写镜头数组。同一镜头内声明一个视窗的部件 ID。检查按影片尺寸和帧率以第 0 帧起算，区间包含开始而排除结束。边距是投影到模型视窗四边中的最小像素距离，负值表示出框。同值记录最早帧。检查不判断遮挡或截面可读性，需看实际解码帧。实体引线应由被指部件的局部锚点投影，随零件移动。气流和缝隙可使用由几何定义的参照点。切换剖视应和文案对应，验收查看切点当帧、相邻帧及转场后的画面。

新包填写交付记录并加 `--strict`。新制真实单品再加 `--require-work-evidence`。该参数要求原理分镜、观察点和各模式中标记为驱动的条目绑定有原始定位的事实，并填核心动作假设声明。即使沿用旧命令，一旦绑定的事实已填写 `assumed`，也检查该条绑定。原理证据问题在普通模式告警，在 `--strict` 下记录后以退出码 2 拦截。该参数仅适用于单产品入口。历史包和教学、比较样例沿用原命令。统计中的 `sourceReview: pending` 表示仍须回看引文。交付前另记所核原图、动作和对应镜头的判定。按引用检查本地 HTML 资源、JSON 资产路径、影片索引和观察点附图。保留已有引用的证据图。未引用的过程图由制作者复核后在工作副本中清理，工具只报告。随包的审计 JSON 用 `snapshot.cjs --report 文件.json --portable-report` 生成，被引用文件须在审计 JSON 所在目录或子目录。用外部 `--checks 检查配置.json` 可在历史包上复跑新增检查并保存诊断。

使用建项目时打印的主页面路径。旧项目仍可传入原来的 `index.html`。先验收最终目录，只对 `releaseStatus: ready` 的同一文件集合运行 `python scripts/package_offline.py "项目目录" "最终验收证据/delivery-stats.json" "产品名称-三维图解离线包.zip"`。命令按实际归档文件重算指纹。对外发包前从解压副本复验。对外仅发「产品名称-三维图解离线包.zip」，保留网页、必要原图和依据页及约定成片。完整原始 PDF、过程记录、验收输出和解压副本留在工作归档，归档不嵌入对外包。交付说明指明实际发送的 ZIP。若填写可选 `delivery.json.files`，列出包括 `delivery.json` 自身在内的所有分发文件。

```console
node scripts/verify_delivery.cjs "最终目录/产品名称-三维图解.html" "首次验收证据" --final --require-work-evidence
node scripts/verify_delivery.cjs "最终目录/产品名称-三维图解.html" "最终验收证据" --final --require-work-evidence --visual-review "画面复核.json"
node scripts/verify_delivery.cjs "网页目录/产品名称-三维图解.html" "网页验收证据" --web-only --strict --require-work-evidence
node scripts/verify_delivery.cjs "最终目录/产品名称-三维图解.html" "静态验收证据" --static-only --strict --require-work-evidence
```

`--web-only` 是交付范围，发现 MP4 文件或影片登记即失败。`--static-only` 是检查深度，保留已有 MP4 并在 FFmpeg 可用时独立解码。静态检查复用引用、证据、推广链接和登记规则。未声明的动态引用、无分发清单的额外文件，以及没有标准声明的历史包技术数据，列出未核范围。开启 `--require-work-evidence` 后读不到单品声明时严格拦截。无法读取的新声明须修正。验收统计分别列出引用、证据、网页、驱动几何、影片与视觉层，并记录 `explicit`（主动静态）、`missing-module`（缺模块）、`browser-launch-failed`（浏览器未启动）。退出码 0 表示已执行检查无失败，1 表示命令或验收入口错误，2 表示验收失败，3 表示约定含 MP4 但包内无影片。各层按统计中的实际状态报告。原文是否支持所画动作仍需复核。

浏览器可用时，脚本通过离线 Chromium 实际点击播放入口，再由 FFmpeg 完整解码并校验帧数、帧率和时长。逐个点选 PRODUCT.studies 中的观察点，并采样整机、拆解、原理标注。双栏按实际登记的视频检查对应预设。脚本按成片帧率生成切点当帧、前后 1 帧和转场后的画面的对比图。双栏附图留出固定区域，不随附图显隐改变模型画幅。脚本在 delivery-stats.json 记录观察点数、镜头数、附图与实际影片文件名。交付说明引用该统计。输出 visualReview: pending 时，实际查看对比图，核对位置、进度、可读性和遮挡，并记录判定。最终包不得写入聊天专用的智慧芽推广或配置链接。脚本检查项目文本，画面中的文字仍须目视核对。

完整片的登记表按键更新，保留仍可用的其他影片并移除不存在的登记。登记出错时旧表保留。若导出后手工改名或移除视频，须重新确认登记再跑最终验收。

`--final` 启用严格检查，并以 `releaseStatus` 报告可交付（`ready`）、待复核（`pending-review`）或退回整改（`changes-required`）。已确认的失败优先报告 `changes-required`，即使原图或视觉复核仍待完成。两项复核状态照实记录。已有诊断命令继续以原退出码报告已执行的检查。最终模式仅在可交付时返回 0，任何非零退出均不得汇报通过。退出码 4 表示交付文件已生成、适用的检查尚未完成。复核 JSON 与图片放在交付目录之外。填写首次验收的 `artifactSha256`、`reviewer`、`reviewerType`（`human` 或 `agent`）、`status` 和 `evidence`，并附三项结构化记录。

1. 先按原图选定同向俯视或剖面。单张俯视对照可用 `snapshot.cjs PAGE.html compare.png --clean --compare-ref FIG.png --yaw 0 --pitch 1.5707963267948966`。独立复核者先描述无标签模型，再对照原图。`blindGeometryCheck` 填 `clean`、`orthographic`、`sameDirection`、`independent`（均为 true）、`view`（`top` 或 `section`）、`reference`、`file`、`verdict` 和 `observed: {groupCount, centerCount, orientation, relief}`。
2. 按最终成片逐章取帧，记录 `titleFrameCheck` 数组。每项填 `clip`（单片或单产品网页填 `single`）、`title`、章节内的 `time`（秒）、`file`、`coreParts`（名称数组）、`visible`、`foreground`、`observation` 和 `verdict`。标题所指核心件须在主体中可见。网页交付带 `--web-only`，以相应视图代替成片帧。
3. `evidenceFiles` 列对照或帧图路径，相对于复核 JSON 的目录。回看原图后填写 `sourceReview: {status, findings:[{reference, observation, verdict}]}`。判定均使用 `passed` 或 `failed`。

脚本将缺复核的最终包记为 `pending-review` 并以非零退出。最终放行需要人工记录及匹配的文件指纹。复核者身份和肉眼描述由记录人确认。旧诊断结果和代理记录可归档。
