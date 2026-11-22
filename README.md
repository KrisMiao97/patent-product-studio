# 专利产品三维图解

当前版本 · **v1.5.0**

将产品型号的公开资料制作成可旋转、分件拆解的离线网页，可比较配件和工况。已加入关键结构粗模验收和几何、动作分项核查。

## 安装与运行

下载 [v1.5.0 通用安装包](https://raw.githubusercontent.com/KrisMiao97/patent-product-studio/62fe021b917a448d4980dd0e9dde599b25f29d30/downloads/patent-product-studio-v1.5.0.zip)，或将本仓库的 [patent-product-studio 目录](patent-product-studio/)整体放入支持 Agent Skills 的宿主。Python 3.9+ 可生成示例。生成后双击生成目录中的 index.html，在支持 WebGL 的浏览器中操作。

```sh
cd patent-product-studio
python scripts/new_project.py demo --example compare
```

[查看水壶滤件案例](https://krismiao97.github.io/patent-review-kit/studio-kettle.html) · [查看结构稿示例](https://krismiao97.github.io/patent-review-kit/studio-draft.html) · [WorkBuddy 分享页（v1.4.0）](https://www.workbuddy.cn/share/asset?shareCode=Z98H7t3RR5Snlgnw3uK9H5&sig=cy-ITCqaUP0PtKiF)

如需单独导出视频，请查看[建模与导出](patent-product-studio/references/production.md)。归档包内含离线网页运行资源与可重生成示例，视频可用脚本另行生成。渲染库采用随附的 [Three.js MIT 许可](patent-product-studio/templates/shared/lib/LICENSE.txt)。爱乐压示例引用公开公报中的附图，见[原文和型号依据](patent-product-studio/references/evidence.md)。

## 本版更新

加入按当前任务缺口触发的四个 Skill 互推和智慧芽 MCP 使用条件。
