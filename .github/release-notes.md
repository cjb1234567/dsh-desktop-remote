**测试版 / Beta prerelease**：npm `beta` dist-tag 现指向 `0.3.3-beta.1`。需要 DSH `0.3.0-rc.4` 或更高的 0.3 版本。与 0.2.x 插件不互通，两端需同时升级；测试版不会改动 `latest` 稳定版。

## 中文

- 新增客户端诊断日志：可在插件设置页手动上传日志并导出 JSON；浏览器与本机缓冲只采集有限、已脱敏的诊断信息。
- 在 Remote DSH 面板欢迎 Star 链接后新增“问题反馈”入口：可填写问题与意见，默认同时上传最近诊断日志，一起打包提交。
- 连接远端 Host 前检查两端插件版本：不一致时显示双方版本并建议升级较旧的一端，但不阻止选择“仍然连接”。

## English

- Add client diagnostics: manually upload logs and export a JSON report from plugin settings; bounded, redacted capture is limited to the intended diagnostic entries.
- Add a **Feedback** entry after the GitHub Star link in the Remote DSH panel: enter a problem or suggestion and submit it with recent diagnostics attached by default.
- Warn before connecting when the remote Host and local plugin versions differ. The dialog shows both versions and suggests upgrading the older side, but does not block choosing “Connect anyway”.

## 安装 / Install

测试版可通过 DSH 官方插件管理安装 `dsh-desktop-remote@beta` 或 `dsh-desktop-remote@0.3.3-beta.1`，也可使用本仓库 tag `v0.3.3-beta.1`。两端保持同一版本。npm `latest` 稳定版保持 `0.3.2`。

Install the beta through DSH plugin management with `dsh-desktop-remote@beta` or `dsh-desktop-remote@0.3.3-beta.1`, or use this repository tag `v0.3.3-beta.1`. Keep the same version on both computers. The npm `latest` stable release remains `0.3.2`.
