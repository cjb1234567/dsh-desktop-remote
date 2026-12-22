**正式版 / Stable**：npm `latest` dist-tag 现指向 `0.3.0`。需要 DSH `0.3.0-rc.4` 或更高的 0.3 版本。与 0.2.x 插件不互通，两端需同时升级。

## 中文

- 支持 DSH `0.3.0`：更新 Native Remote 接口、模型与文档预览接口，以及 CodeX / ACP 虚拟工作区所需入口。
- 修复远程工作区展开右侧边栏时顶部状态条与「退出」被隐藏的问题；状态条会移开右侧边栏并保持可点击。
- 修复 npm 安装版在 DSH 冷启动时远程入口不可用、状态条不显示的问题：发布包运行时自包含，bundle patch 正确注入 `webServer`。
- 本插件独立运行，不识别、停用或改写其他插件；共享 Gateway 时只恢复自己仍持有的方法，避免卸载顺序覆盖其他插件。

## English

- Support DSH `0.3.0`: update the native Remote APIs, model and document-preview APIs, and the entries required by CodeX / ACP virtual workspaces.
- Fix the top Remote status strip and Exit action disappearing when the DSH 0.3 right sidebar is expanded. The strip moves clear of that column and remains clickable.
- Fix the npm-installed Remote entry being unavailable and the status strip missing after a fresh DSH start. The published runtime is self-contained and its bundle patch injects `webServer`.
- Run independently of other plugins without identifying, disabling, or rewriting them. Shared Gateway methods are restored only while this plugin still owns them, so disposal order cannot remove another plugin's wrapper.

## 安装 / Install

正式版可通过 DSH 官方插件管理安装 `dsh-desktop-remote@latest` 或 `dsh-desktop-remote@0.3.0`，也可使用本仓库 tag `v0.3.0`。两端保持同一版本。

Install the stable release through DSH plugin management with `dsh-desktop-remote@latest` or `dsh-desktop-remote@0.3.0`, or use this repository tag `v0.3.0`. Keep the same version on both computers.
