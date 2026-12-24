**测试版 / Beta prerelease**：npm `beta` dist-tag 现指向 `0.3.3-beta.2`。需要 DSH `0.3.0-rc.4` 或更高的 0.3 版本。与 0.2.x 插件不互通，两端需同时升级；测试版不会改动 `latest` 稳定版。

## 中文

- 修复打包插件缺少默认收集端配置、问题反馈提示“尚未配置反馈收集地址”的问题：内置默认收集地址和共享客户端上传令牌，手动上传日志与问题反馈开箱可用；共享令牌只能提交数据。
- 本地开发环境文件改名为 `.env.development`，明确开发专用且不进入插件包。
- 本版本同时包含 `0.3.3-beta.1` 的客户端诊断日志、问题反馈入口与连接前插件版本不一致提示。

## English

- Fix the packaged plugin missing default collector settings (which showed “feedback collector is not configured” on submit): ship a built-in collector URL and shared client upload token so manual log upload and feedback work out of the box. The shared token can only submit data.
- Rename the local development env file to `.env.development`; it is development-only and is not included in the plugin package.
- This build also includes the client diagnostics, Feedback entry and connection-time version warning from `0.3.3-beta.1`.

## 安装 / Install

测试版可通过 DSH 官方插件管理安装 `dsh-desktop-remote@beta` 或 `dsh-desktop-remote@0.3.3-beta.2`，也可使用本仓库 tag `v0.3.3-beta.2`。两端保持同一版本。npm `latest` 稳定版保持 `0.3.2`。

Install the beta through DSH plugin management with `dsh-desktop-remote@beta` or `dsh-desktop-remote@0.3.3-beta.2`, or use this repository tag `v0.3.3-beta.2`. Keep the same version on both computers. The npm `latest` stable release remains `0.3.2`.
