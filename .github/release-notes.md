## 0.3.6-beta.1 · Remote image and mixed-file upload

修复远程会话拖入纯图片、纯文件及图片/文件混合批次时的上传失败。每个文件按顺序分块上传到所选远程工作区；确认保存后才插入 `@` 引用，同名文件不会覆盖。Better Sidebar 远程文件页使用远端目录，不再回退到本机工作区；旧会话上传目录优先采用 Host 提供的实际 `workingDirectory`。

Fixed failed uploads when dropping pure images, files or mixed image/file batches into a remote DSH session. Files upload sequentially in chunks to the selected remote workspace. References are inserted only after save confirmation; name collisions never overwrite. Better Sidebar remote navigation no longer falls back to the local workspace, and legacy Host uploads prefer the Host's actual working-directory projection.

## Install / 安装

`dsh-desktop-remote@0.3.6-beta.1` · DSH `^0.3.0-rc.4` · both computers must use the same plugin version.

## 0.3.4 · MIT + No Capture

从本版起，DSH Desktop Remote 的原创部分采用 [MITNC-1.1](https://github.com/cjb1234567/dsh-desktop-remote/blob/v0.3.4/LICENSE)。NC 指 No Capture，并非禁止商用。未被排除的用户可按条款商用和转售。上游 MIT 许可、第三方许可和旧版授权不变。

Starting with this release, this fork's own contributions are source-available under [MITNC-1.1](https://github.com/cjb1234567/dsh-desktop-remote/blob/v0.3.4/LICENSE). NC means No Capture, not NonCommercial. Non-excluded users may use and resell the software commercially under its terms. The [upstream MIT license](https://github.com/cjb1234567/dsh-desktop-remote/blob/v0.3.4/UPSTREAM-MIT.txt), third-party licenses and prior releases are unaffected.

## 安装 / Install

`dsh-desktop-remote@0.3.4` · DSH `^0.3.0-rc.4` · 两端保持同一插件版本。Use the same plugin version on both computers.
