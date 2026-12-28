## 0.3.8-beta.2 · DSH 版本兼容 / DSH compatibility

放宽 DSH 版本兼容声明：`engines.dsh` 与 `@deepseek-ai/dsh-*` peer range 改为 `>=0.3.0-rc.4`，不再限制在 `0.3.x`；运行时版本判断改为按下界向前兼容，后续兼容的 DSH 版本继续使用 Session V3 及现代命令、工作区和终端协议。

Widen the DSH compatibility declarations: `engines.dsh` and the `@deepseek-ai/dsh-*` peer ranges are now `>=0.3.0-rc.4` instead of being capped at `0.3.x`. Runtime version checks are forward-compatible lower bounds so later compatible DSH releases keep Session V3 and the modern command, workspace and terminal protocols.

此测试版需在客户端与 Host 两端安装同一版本。测试版发布到 npm `beta` 标签，不会改动稳定版 `latest` 标签。

Install the same prerelease on both the Client and Host. This prerelease uses npm's `beta` tag and does not change the stable `latest` tag.

## 安装 / Install

`dsh-desktop-remote@0.3.8-beta.2` · DSH `>=0.3.0-rc.4`

请客户端与 Host 安装同一测试版，并重启两端。此版本支持 DSH `0.3.0-rc.4` 及后续版本；兼容范围不表示未来版本均已通过运行验证。

Install the same prerelease on the Client and Host, then restart both. This release supports DSH `0.3.0-rc.4` and newer; a compatible range does not mean every future runtime has been verified.
