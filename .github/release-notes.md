**正式版 / Stable release**：npm `latest` dist-tag 现指向 `0.3.3`。需要 DSH `0.3.0-rc.4` 或更高的 0.3 版本。与 0.2.x 插件不互通，两端需同时升级。

## 中文

- 新增客户端诊断日志：可在插件设置页手动上传日志并导出 JSON；采集有界且已脱敏，不进行后台自动上传。
- 在 Remote DSH 面板欢迎 Star 链接后新增“问题反馈”入口：可填写问题或意见，默认附带最近诊断日志一起提交；打包插件内置默认收集地址和共享客户端上传令牌，开箱可用。
- 连接远端 Host 前检查两端插件版本：不一致时显示双方版本并建议升级较旧的一端，但不阻止选择“仍然连接”。

## English

- Add client diagnostics: manually upload logs and export a JSON report from plugin settings; capture is bounded, redacted, and never runs in the background.
- Add a **Feedback** entry after the GitHub Star link in the Remote DSH panel: enter a problem or suggestion with recent diagnostics attached by default. The packaged plugin includes a built-in collector URL and shared client upload token so it works out of the box.
- Warn before connecting when the remote Host and local plugin versions differ. The dialog shows both versions and suggests upgrading the older side, but does not block choosing “Connect anyway”.

## 安装 / Install

正式版可通过 DSH 官方插件管理安装 `dsh-desktop-remote@latest` 或 `dsh-desktop-remote@0.3.3`，也可使用本仓库 tag `v0.3.3`。两端保持同一版本。

Install the stable release through DSH plugin management with `dsh-desktop-remote@latest` or `dsh-desktop-remote@0.3.3`, or use this repository tag `v0.3.3`. Keep the same version on both computers.
