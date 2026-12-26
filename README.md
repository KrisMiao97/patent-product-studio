# 专利产品三维图解

给出产品型号和能核查的公开资料，例如产品说明书、专利公报或附图。专利产品三维图解把相关部件做成可离线打开的交互网页，你可以转动视角、拆开部件，或在两种工况间切换，观察它们怎样配合。

[打开水壶互动图解](https://krismiao97.github.io/patent-review-kit/studio-kettle.html) · [在本地运行翻盖示例](#安装与运行) · 当前仓库源码 · **v1.7.1**

## 取出水壶滤件时，壶嘴里的框架会一起出来吗？

看 US5672274A 的壶嘴局部。**左图是工作位置，右图是取出时**。橙色是滤件 44，绿色是连接框架 46。对照两图，滤件沿槽向上抽出，连接框架仍固定在壶体上。

![同一视角下的两个状态。左图橙色滤件插在绿色连接框架里，右图滤件已向上抽出，绿色框架仍留在壶嘴。](docs/readme/kettle-filter-states.png)

打开[互动图解](https://krismiao97.github.io/patent-review-kit/studio-kettle.html)，点“取出时”，再点回“工作位置”；拖动模型可以换个角度看。动作依据见 US5672274A 图 2、3、4A–4B，可直接[查看滤件 44 和框架 46 的原始附图（PDF 第 3 页）](https://patentimages.storage.googleapis.com/5e/6a/87/d830815951b129/US5672274.pdf#page=3)。截图取自该演示，模型尺寸和抽出行程均为示意。

## 安装与运行

将本仓库的 [patent-product-studio 源码目录](patent-product-studio/)整体放入支持 Agent Skills 的宿主。Python 3.9+ 可生成示例。生成后打开脚本打印的三维图解 HTML，在支持 WebGL 的浏览器中操作。

```sh
cd patent-product-studio
python3 scripts/new_project.py demo --example compare
```

上面的命令生成翻盖教学模型。选择“同动作换配件”，可比较基础铰链和带限位块的铰链在同一开盖动作下分别停在哪里。

[查看结构稿示例](https://krismiao97.github.io/patent-review-kit/studio-draft.html) · [WorkBuddy 分享页（v1.4.0）](https://www.workbuddy.cn/share/asset?shareCode=Z98H7t3RR5Snlgnw3uK9H5&sig=cy-ITCqaUP0PtKiF)

如需单独导出视频，请查看[建模与导出](patent-product-studio/references/production.md)。归档包内含离线网页运行资源与可重生成示例，视频可用脚本另行生成。渲染库采用随附的 [Three.js MIT 许可](patent-product-studio/templates/shared/lib/LICENSE.txt)。爱乐压示例引用公开公报中的附图，见[原文和型号依据](patent-product-studio/references/evidence.md)。

## 本版更新

### v1.7.1

- 修复通用单品模板拖动进度条时弹回旧进度的问题。播放结束后点“重新播放”再立即暂停，进度读数和模型姿态都回到起点。
- 短片左侧文案和专利附图随画幅调整。出处较长或画幅偏矮时，附图随可用空间缩放，并为页脚留出位置。

### v1.7.0

- 新建单品默认使用离线软箱反射和随模型尺度调整的阴影。旧产品继续沿用原有光照。
- 单品可提供透视、实体和隐藏三种外壳状态，并按阅读顺序分组观察点与部件。
- 截图可指定外壳、观察中心和焦点。几何验收会临时显出已登记外壳，测完恢复视图。[单品模板配置](patent-product-studio/references/production.md#棚拍外壳与导览)

### v1.6.10

- 恢复交付验收、装配关系、独立视觉复核、影片与分发的回归测试。
- 导片与验收会检测 FFmpeg 的实际编解码能力。未指定 FFmpeg 时，先查 PATH，再查常见安装位置。缺少完整版时，仍可按原约定部分交付离线互动网页，并在浏览器可用时导出关键帧。安装和验收步骤见[建模与导出](patent-product-studio/references/production.md)。

### v1.6.9

网页同步支持 macOS 的系统临时目录路径。不同进程使用不同的临时目录，或通过大小写别名访问同一目标时，会争用同一组同步锁。

### v1.6.8

首个可用网页可以同步到指定目录，保留原有笔记和用户指定的 `index.html`。约定的 MP4 遇阻时，交付说明列出已完成的文件、检查结果和缺口。正式离线包仍须通过最终验收。

### v1.6.7

- 验收先报告已确认的硬错误。原图和视觉复核分别记录。
- 单品最终验收拦截缺少部件归属的标注。历史包普通诊断保留读取能力，并提示未绑定的标注。
- 工作态支持端面接触、径向刮板、轴向退出和标注偏移检查。最终放行要求原图对照和结构化视觉复核。

历史归档 ZIP · [v1.7.1](downloads/patent-product-studio-v1.7.1.zip) · [v1.7.0](downloads/patent-product-studio-v1.7.0.zip) · [v1.6.8](downloads/patent-product-studio-v1.6.8.zip) · [v1.6.7](downloads/patent-product-studio-v1.6.7.zip) · [v1.5.0](downloads/patent-product-studio-v1.5.0.zip)
