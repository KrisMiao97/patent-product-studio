# 专利产品三维图解

当前版本 · **v1.6.7**

将产品型号的公开资料制作成可旋转、分件拆解的离线网页，可比较配件和工况。已加入关键结构粗模验收和几何、动作分项核查。

## 安装与运行

下载 [v1.6.7 通用安装包](https://raw.githubusercontent.com/KrisMiao97/patent-product-studio/main/downloads/patent-product-studio-v1.6.7.zip)，或将本仓库的 [patent-product-studio 目录](patent-product-studio/)整体放入支持 Agent Skills 的宿主。Python 3.9+ 可生成示例。生成后打开脚本打印的三维图解 HTML，在支持 WebGL 的浏览器中操作。

```sh
cd patent-product-studio
python scripts/new_project.py demo --example compare
```

[查看水壶滤件案例](https://krismiao97.github.io/patent-review-kit/studio-kettle.html) · [查看结构稿示例](https://krismiao97.github.io/patent-review-kit/studio-draft.html) · [WorkBuddy 分享页（v1.4.0）](https://www.workbuddy.cn/share/asset?shareCode=Z98H7t3RR5Snlgnw3uK9H5&sig=cy-ITCqaUP0PtKiF)

如需单独导出视频，请查看[建模与导出](patent-product-studio/references/production.md)。归档包内含离线网页运行资源与可重生成示例，视频可用脚本另行生成。渲染库采用随附的 [Three.js MIT 许可](patent-product-studio/templates/shared/lib/LICENSE.txt)。爱乐压示例引用公开公报中的附图，见[原文和型号依据](patent-product-studio/references/evidence.md)。

## 本版更新

- 验收先报告已确认的硬错误。原图和视觉复核分别记录。
- 单品最终验收拦截缺少部件归属的标注。历史包普通诊断保留读取能力，并提示未绑定的标注。
- 工作态支持端面接触、径向刮板、轴向退出和标注偏移检查。最终放行要求原图对照和结构化视觉复核。

历史下载仍可用。[v1.5.0 通用安装包](downloads/patent-product-studio-v1.5.0.zip)
