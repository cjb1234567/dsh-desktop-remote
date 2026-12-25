## 0.3.5-beta.1 · Remote file upload

在远程 DSH 会话中拖入文件时，文件会分块上传到远程工作区，确认保存后才插入 `@` 文件引用。同名文件不会覆盖；Better Sidebar 不再把远程文件列表回退成本机工作区。旧会话目录解析优先使用 Host 提供的实际 `workingDirectory`。

Drop files into a remote DSH session to upload them to its workspace. References are inserted after save confirmation; name collisions never overwrite. Remote file navigation no longer falls back to the local workspace when Better Sidebar is installed, and legacy Host workspace uploads prefer the Host's actual working-directory projection.

## Install / 安装

`dsh-desktop-remote@0.3.5-beta.1` · DSH `^0.3.0-rc.4` · both computers must use the same plugin version.

## 0.3.4 · MIT + No Capture

从本版起，DSH Desktop Remote 的原创部分采用 [MITNC-1.1](https://github.com/cjb1234567/dsh-desktop-remote/blob/v0.3.4/LICENSE)。NC 指 No Capture，并非禁止商用。未被排除的用户可按条款商用和转售。上游 MIT 许可、第三方许可和旧版授权不变。

Starting with this release, this fork's own contributions are source-available under [MITNC-1.1](https://github.com/cjb1234567/dsh-desktop-remote/blob/v0.3.4/LICENSE). NC means No Capture, not NonCommercial. Non-excluded users may use and resell the software commercially under its terms. The [upstream MIT license](https://github.com/cjb1234567/dsh-desktop-remote/blob/v0.3.4/UPSTREAM-MIT.txt), third-party licenses and prior releases are unaffected.

## 安装 / Install

`dsh-desktop-remote@0.3.4` · DSH `^0.3.0-rc.4` · 两端保持同一插件版本。Use the same plugin version on both computers.
