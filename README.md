# DSH Desktop Remote

[中文](<README.zh.md>) · [日本語](<README.ja.md>) · [Documentation](<docs/README.md>)

**Close your laptop. DSH keeps working on your office computer.**

Keep DeepSeek Harness (DSH) running on an office computer that stays awake, and it's ready 24/7. At home or on the road, connect your laptop over a trusted LAN or VPN and pick up the same DSH session.

Before heading out, ask DSH to add pagination tests for the orders API, run the regression suite and write a report. Once the run starts, close your laptop. Your office computer (the Host) runs the tests. Reconnect later to read the report in the same session. If a step needs approval or more information, DSH waits for you.

[Install the plugin](<#install>) · [Connect two computers](<#connect-two-computers>)

## See it in action

**Choose a language:** [English](<#demo-english>) · [中文](<#demo-chinese>) · [日本語](<#demo-japanese>) · [subtitle files and high-quality downloads](<https://github.com/cjb1234567/dsh-desktop-remote/releases/tag/v0.3.5>)

### Demo — English

https://github.com/user-attachments/assets/51522209-d679-4357-8a32-a1d1043539a8

### Demo — 中文

https://github.com/user-attachments/assets/73c3810e-ed1a-4ff8-a7ef-b13a5253db69

### Demo — 日本語

https://github.com/user-attachments/assets/553564ed-b61b-4ba6-96fb-8ff7a3fa348b

The demo shows the intended workflow: keep DSH running on an office computer, send a task from a laptop, close the laptop, and reconnect later to find the result in the same session. The Host continues the work; steps that require approval or more input wait for you.

## Why this plugin exists

I wanted to switch computers without rebuilding my development environment or losing the conversation. DSH Desktop Remote uses the official Typert Remote carrier to open the Host's workspace in the native DSH interface on my laptop. Project files, model settings and tools stay on the Host. I can still preview files, open a terminal and approve tool calls from my laptop.

## IP + port, without intermediaries

The plugin connects directly to the Host's **IP address and listening port**. It does not route through a relay service, require an account or cloud login, or use P2P discovery, hole punching or WebRTC negotiation. A shorter connection path means fewer service dependencies and fewer moving parts when diagnosing reliability problems.

**You choose the network; the plugin connects the endpoints.** Use your existing trusted LAN, or a trusted private network/VPN you configure separately to make the Host address reachable. Routing, firewall rules and any underlying network service are managed outside the plugin. The plugin neither selects nor guarantees those channels; connection stability depends on the computers and network you use. Do not expose the listener directly to the public Internet.

No account login does **not** mean unauthenticated access: the connection still proves a shared token inside the Noise handshake, performs Noise IK identity verification and encryption, and preserves native Host permissions. First-contact discovery risks are described under [Security](<#security>).

Repository: [cjb1234567/dsh-desktop-remote](<https://github.com/cjb1234567/dsh-desktop-remote>) · npm package: [`dsh-desktop-remote`](<https://www.npmjs.com/package/dsh-desktop-remote>)

## Project name and version

The product is **DSH Desktop Remote**; the repository, plugin identifier and npm package all use **`dsh-desktop-remote`**. Install the [npm package](<https://www.npmjs.com/package/dsh-desktop-remote>) without a version suffix to follow npm's `latest` release.

Earlier plugin names are not aliases: remove any earlier installation through its original profile's plugin manager, then explicitly install and configure `dsh-desktop-remote`. Existing settings are not automatically migrated. Historical changelog entries retain their original names and versions.

## Release channels

`0.3.6-beta.1` is a beta prerelease for testing remote image and mixed-file uploads. It uses npm's **`beta`** tag; the stable **`latest`** release remains `0.3.5`. Both computers must use the same plugin version. `0.2.x` plugins are not interoperable with `0.3.x` releases.

## Features

- **Native remote workspace:** enter the Host's Harness environment without a separate chat client.
- **Sessions and tools:** continue conversations, send prompts, select models and use native permissions and approvals.
- **Agent workspaces:** operate the Host's **CodeX** and ACP coding agents (Cursor, Claude, Antigravity, Pi and OpenCode) in the same Remote window: browse their workspaces and sessions, continue conversations, send prompts, answer approvals and use their supported file/terminal tools.
- **Workspace access:** use supported native file browsing, read-only previews and interactive terminals.
- **Agent-assisted remote work:** native Harness Agents can discover Hosts and workspaces, read and manage remote sessions, and transfer authorized workspace files through scoped tools.
- **Development previews:** access Host-local HTTP/WebSocket services through explicitly authorized loopback ports.
- **Direct connection:** import a private connection URL or enter the Host address, port and token manually; save connections for later use.
- **Encrypted business traffic:** identity-proved Noise IK plus a shared-token proof carried inside the handshake protect the remote channel; neither travels over plain HTTP.
- **Coexistence:** installs alongside the upstream `ds-harness-remote` plugin. If that plugin is running, this one keeps its sidebar entry visible but suspends its Host runtime, and resumes automatically when the other one stops; the two cannot own the same Harness Gateway at once.

Available UI features depend on the Host's capabilities and the plugin's fixed access boundaries. This plugin is not an OS remote desktop and does not expose an unrestricted filesystem, shell or generic tool RPC service.

## Agent workspaces (CodeX and ACP)

The Remote workspace picker shows the Host's native Harness workspaces and, when available, the workspaces of CodeX and ACP agents installed on the Host. Selecting an agent workspace opens its own session catalogue; sessions and execution stay on the Host, while the Remote client projects them in memory without writing them into the DSH session database.

Supported backends are discovered by running the corresponding CLI on the Host:

| Backend | Host command |
| --- | --- |
| CodeX | `codex` |
| Cursor | `agent` |
| Claude | `claude-agent-acp` |
| Antigravity | `agy` |
| Pi | `pi-acp` |
| OpenCode | `opencode` |

Open **Plugin settings → More Coding Agents** to check availability and enable or disable each backend. A backend that is not installed or fails to start stays unavailable and does not block the others. CodeX and ACP sessions use their own fixed RPC/stream allowlists; tool calls execute with the Host user's permissions and still honour each agent's approval flow. Remote clients cannot add arbitrary backends or endpoints.

## Install

You need an existing, compatible DeepSeek Harness installation on **both computers**. npm is the default installation source:

1. Open **Plugin management → Install** and choose the npm/package source if prompted.
2. Enter **`dsh-desktop-remote`**, without a version or channel suffix.
3. Install and restart Harness. Keep the plugin versions aligned on both computers.

For an existing CLI `web` profile:

```sh
dsh plugin --profile web add -w dsh-desktop-remote
```

**GitHub alternative:** enter `github:cjb1234567/dsh-desktop-remote` in the plugin manager's GitHub install source, without pinning a tag. For CLI:

```sh
dsh plugin --profile web add -w github:cjb1234567/dsh-desktop-remote
```

Use Desktop's own plugin manager or official launcher for its reserved `desktop` profile. DSH Desktop Remote runs inside Harness, not as a standalone application. See [installation](<docs/installation.md>) and [Host compatibility](<docs/compatibility.md>) for details.

## Connect two computers

1. **On the Host**, open the plugin's local LAN settings. Listening is **off by default**.
2. Select a trusted IPv4 interface and port (default **`59290`**). A private random token is generated automatically.
3. Edit the parameters while listening is stopped, then enable listening to save and start. Parameters are read-only while it is running.
4. Copy the connection URL shown in the local Host card and share it privately with the other computer.
5. **On the client**, open the remote workspace entry, paste the URL into **Connection URL** and connect. Manual address, port and token entry is also available.
6. Select the Host's native Harness workspace to enter its UI and continue your work.

The connection URL imports plugin settings; it is **not a remote website to open in a browser**. The client does not need its own LAN listener enabled just to connect to another Host. Keep Harness running on the Host and allow the selected listener port only on a trusted network.

## Diagnostics logs

The plugin settings page includes a **Diagnostics logs** card. The packaged plugin ships with a developer collector URL (`diagnostics.uploadUrl`) and shared client upload token suited for manual upload and feedback; click **Upload logs** to send new bounded, redacted diagnostics directly over HTTPS to that collector—never to the paired Remote Host. The settings can override the URL/token for a custom collector. This version does not upload in the background. **Export diagnostics** downloads a JSON report locally, even while disconnected or stuck reconnecting. A **Feedback** button after the Star link in the Remote DSH panel lets users submit a problem or suggestion with recent diagnostics attached by default. See [client diagnostics](<docs/diagnostics.md>) for the upload protocol, feedback flow, collection limits and privacy boundaries.

## Security

- **First contact uses unauthenticated discovery, anchored by the URL fingerprint.** `GET /lan/v1/host` and the WebSocket upgrade carry no credential and expose only public Host metadata. The shared token is proved inside the Noise handshake, so passive LAN observers cannot read it. A generated connection URL also carries `&fingerprint=` (SHA-256 of the Host identity key); the client verifies it before revealing the token proof, so a URL imported from a trusted channel anchors first contact and an on-path attacker can only cause DoS. Manual address entry or older URLs without the fingerprint remain TOFU: compare the Host fingerprint out of band before trusting that pairing.
- **Treat the token and full connection URL as credentials.** The URL fragment reduces accidental HTTP leakage but does not make sharing safe. Keep them out of logs, screenshots, public messages and version control; rotate the Host token if exposed.
- **Use a trusted network and firewall.** Do not expose the LAN listener through public port forwarding or a public tunnel. Prefer a specific trusted interface over listening on all interfaces.
- **Native permissions remain in force.** Host-validated workspace/session authority and fixed endpoint allowlists apply to remote access; a LAN connection does not grant unrestricted access.
- **Terminals run as the Host OS user**, independently of Agent approvals. They are enabled by default; disable them in Host-local access settings if unnecessary.
- **Development previews are opt-in.** The `loopback.ports` allowlist is empty by default and limits access to approved Host loopback services. Remote clients cannot change the plugin's own access settings.

Read the [plugin guide](<packages/plugin/README.md>), [encryption documentation](<docs/end-to-end-encryption.md>) and [privacy notice](<docs/PRIVACY.md>) before sharing access.

## Documentation

- [Documentation index](<docs/README.md>)
- [Plugin usage and configuration](<packages/plugin/README.md>)
- [Installation](<docs/installation.md>) · [Compatibility](<docs/compatibility.md>)
- [Networking](<docs/network.md>) · [Encryption](<docs/end-to-end-encryption.md>)
- [Protocol](<docs/protocol.md>) · [Privacy](<docs/PRIVACY.md>)
- [Changelog](<docs/CHANGELOG.md>) · [Development roadmap](<docs/TODO.md>)

## Acknowledgments and license

Starting with 0.3.4, this fork's own contributions are source-available under [MIT + No Capture (MITNC-1.1)](LICENSE). Commercial use and resale are permitted subject to the license, including its Excluded Party rules. Earlier releases retain their original licenses.

Thanks to **liguobao** and **DSH Remote contributors** for [ds-harness-remote](https://github.com/liguobao/ds-harness-remote). Upstream code remains under [MIT](UPSTREAM-MIT.txt). Third-party components retain their own licenses.

DSH Desktop Remote is not an official DeepSeek product. DeepSeek and related names and marks belong to their respective owners.
