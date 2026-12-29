## 0.3.9-beta.1 · 远程文件选择上传 / Remote file picker upload

修复远程工作区中点击输入框「+ → 文件」选择文件后仍插入本机路径引用的问题。远程模式下，所选文件会分块上传到当前远程会话工作区，保存确认后插入 `@` 引用；本地模式保持原有行为。

Fix the Remote workspace file picker still inserting a local path reference from the composer's "+ → File" action. In Remote mode, picked files now upload in chunks to the active Remote session workspace and a workspace `@` reference is inserted after the save is confirmed. Local behavior is unchanged.

此测试版需在客户端与 Host 两端安装同一版本。测试版发布到 npm `beta` 标签，不会改动稳定版 `latest` 标签。

Install the same prerelease on both the Client and Host. This prerelease uses npm's `beta` tag and does not change the stable `latest` tag.

## 安装 / Install

`dsh-desktop-remote@0.3.9-beta.1` · DSH `>=0.3.0-rc.4`

请客户端与 Host 安装同一测试版，并重启两端。此版本仅用于测试，不会覆盖稳定版 `latest`。

Install the same prerelease on the Client and Host, then restart both. This prerelease is for testing and does not replace stable `latest`.
