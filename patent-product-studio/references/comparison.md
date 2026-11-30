# 并排三维对比

## 确定要比较的变量

- **同工况换配件。** 锁定主机的型号与版本。使用同一规格的相关耗材和同一动作条件。两栏拍同一阶段，标出各自出现的动作和出口。
- **同配件换工况。** 锁定主机和配件，写出每栏的起始条件、输入动作、结束条件。一侧可以保持静止，另一侧可以推进。说明哪些阶段真正对应，及哪些画面只是把两种状态放到一起观察。
- 证据只支持定性时，使用“关阀”“开始出液”一类状态词。液位、速度、尺寸、力或压差如缺少工况匹配的实测，均标成示意。比较结果不能从图解的时间或动画快慢外推。

| 要核对的陈述 | 记录的来源 | 在页面或影片中的表达 |
| --- | --- | --- |
| 配件适配该型号 | 厂家配件页、零件编号、公开说明书的版本与步骤 | 栏名、规格、条件，保持两边都可见 |
| 这个结构在专利里怎样画 | 公开号、附图/标号、权项与选定实施例 | 原图局部及原页链接。只有专利材料时，注明实施例 |
| 这种工况为何改变结果 | 对应操作说明、工况一致的验证或明确限定的推断 | 阶段文字和运动方向。写清不能确认的尺寸、时间和数值 |
| 左右看到的动作先后 | 共有步骤或分别定义的观察时刻 | 共享演示进度与等比例、同坐标取景。某侧没有该动作时写出对应状态 |

## 换成自己的产品

`--example compare` 生成的是一套合页教学数据，有两组可运行的配置。把 `comparison-data.js` 和 `model.js` 换成目标产品。两栏应共享主机几何，通过配件参数选择差异。把 zoom、yaw、pitch、局部镜头中心和裁切选择用于两栏，保证同一比较组的共同部件在同坐标系里。

双栏与单品均可使用[机械基础件库](production.md#机械基础件引线和剖切)。双栏的共用引线读取 `sample().pins`，调用该栏 `model.project([x,y,z])`，按栏独立避让。自定义剖切可在 `draw(view)` 根据 `view.section` 调用 `StudioParts.createSectionPlane()` 建立的控制器，并在该栏渲染器开启局部剖切。无剖切功能时设 `supportsSection: false`。

启用几何自检时，让 `build(host, variant)` 的返回对象补充 `auditRoot` 和可选 `auditCamera`。把 `userData.part` 加在代表同一部件的组或网格上，标签会沿组向下继承。用顶层 `allowedContacts` 登记有意配合的部件对。若某节点只是阴影等绘图辅助，可在该子树根上设 `userData.auditIgnore = true`。各栏独立检测，同名部件可在两栏重复使用。旧模型没有公开几何根时，仍可检查二维标注并继续正常显示。

| 配置 | 内容 |
| --- | --- |
| `variants` | 以配件 ID 为键，值包括 `title` |
| `conditions` | 以工况 ID 为键，值包括 `label`，该标签会进入影片 |
| `experiments` | 多组对比。每组填小写 ID、按钮名、条件说明、含示意边界的 `legend`，以及两栏 `sides: [{variant, condition}, …]` |
| `phases` 和 `jumps` | 每组明确列出 `{at,title,text}` 阶段以及 `{at,label,close}` 观察按钮。阶段从 0 起并严格递增，时间指演示进度 |
| `build(host, variant)` | 返回 `size()`、`project(point)`、`dispose()` 及可选 `canvas`。在 `dispose` 里释放绘图资源。几何和实际姿态函数由产品定义 |
| `sample(model, side, view)` | 用 `view.time` 和工况 ID 确定该栏姿态，绘制一帧，返回短状态文字 `status`、标记 `pins: [[文字, [x,y,z]], …]` 和可选 `state`。跳到同一时刻应得到同一帧 |
| `evidence` | 卡片含 `title`、`facts: [{fact:'fact.xxx'}]` 和 `illustration`。可加 `figure: {src,caption,link}` 和 `detail`，后者还可填折叠按钮的 `label`。旧的内联 `{kind,text,links:[[标题,URL],…]}` 也可使用 |
| `film(time, ease)` | 可选的分镜函数。只返回随时间变化的相机属性。导出固定双栏渲染，与交互复用同一模型和采样函数 |

如果分镜映射了不同时间段，在工况文字里说清楚。例如爱乐压“同滤盖换工况”让左侧固定在插入柱塞前的静置状态，右侧按演示进度从下压初期推进到开阀。该配置用来观察阀的启闭和出口差别。

## 统一登记证据

在 `comparison-data.js` 顶层填写 `sources: [{id,label,url}]` 与 `facts`。证据条目由单品和双栏共用的校验脚本读取，字段详见[共用陈述](production.md)。结论编号以 `fact.` 开头，`revision` 从 1 开始。五种状态为“型号已确认”“专利实施例”“条件推断”“细节未知”“教学示意”。前三种须定位到来源。引用附图时在 `refs` 里写明 `where` 和观察方向 `view`。展示实机操作时须引用型号手册，并填写动作开始的条件。

`compare` 教学样例把 `fact.lid-travel` 同时用于证据卡和右栏镜头。证据卡的 `facts` 填 `[{fact:'fact.lid-travel'}]`，阶段的 `plates` 填 `[null, {fact:'fact.lid-travel'}]`。每栏可加本地原图 `src` 和显示用裁切 `crop`。卡片和镜头会取同一条结论的正文、出处与适用边界。某栏无依据可填 `null`。后续阶段省略 `plates` 即收起。现有内联镜头 `{src,source,note}` 仍可使用。

在 `searchScope` 写清检索对象、范围和截止时间。在 `readings` 中以 `{number,source,depth,date,match,use,used}` 记录所查文献。示例字段含义见[阅读记录](production.md)。`source` 对应来源 ID，日期用 `YYYY-MM-DD`，`used` 为布尔值。检索范围与阅读记录会显示在对比页的资料区。

## 导出和检查

先取得本次动画选择。以下两条导出示例按需要选用。

```console
python scripts/new_project.py "产品双栏" --product "产品名称" --example compare
python scripts/new_project.py "爱乐压双栏" --product "AeroPress Original" --example aeropress-compare
node scripts/render.cjs "产品双栏/产品名称-三维对比图解.html" "产品双栏/产品名称-配件对比.mp4" --comparison accessories
node scripts/render.cjs "产品双栏/产品名称-三维对比图解.html" "产品双栏/产品名称-工况对比.mp4" --comparison conditions
```

两种样例都提供 `accessories` 和 `conditions`。新项目使用自己的组 ID。省略参数时导出第一组，输入未知 ID 会报错。交付同一网页的多个影片时，各组使用独立文件名；已选择动画时，将完整影片导出到网页同一目录，刷新后只有已完成的组显示播放入口。

- 桌面和窄屏都要切组、单看一栏、回到双栏。检查两边是否按定义保持或更新同一进度，标签是否能看全。
- 抽查起点、关键动作前后与终点，乱序跳转再回看相同一帧。影片核对实际帧，检查两栏名称、工况和示意文字均可读。
- 让网页在离线环境下打开。附图保存为本地资源，网页中的来源链接可在联网时回查。交付时保留 HTML 相邻资源。

## 爱乐压样例

`aeropress-compare` 预设两组。**同工况换滤盖**使用标准盖和 Flow Control Filter Cap – Standard，比较正置静置、柱塞就位、按压出液和滤盖局部。**同滤盖换工况**固定 Flow Control，与同滤盖开始按压后的状态并排。示例关联厂家操作说明、侧孔问答、专利标示表和 US7849784B2、US12053114B1 原图。动画中的滴量、阀膜形变、开启时刻和孔数均为示意。
