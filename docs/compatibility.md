# DSH Desktop Remote compatibility

DSH Desktop Remote enters a remote computer's complete native DSH UI and working environment through the official Typert Remote carrier. Sessions, tools, permissions and files remain owned by the Host. LAN is the connection method, not a separate Agent backend.

## Runtime requirements

- Install `github:cjb1234567/dsh-desktop-remote` through official DSH plugin management on both computers, in the profiles actually running.
- The Host must provide the official `typertGateway` and a supported Remote carrier. The local computer must provide the native connection and UI modules required by the plugin.
- The development dependencies use Harness `0.3.0-rc.4` and Cordis `4.2.1`. The plugin declares `engines.dsh: >=0.3.0-rc.4` and matching open-ended `@deepseek-ai/dsh-*` peer ranges, so the version gate does not reject newer DSH releases. Versions before `0.3.0-rc.4`, including the DSH `0.2.x` line, are intentionally excluded: their client Remote API predates this release. A matching package range is **not** proof that every runtime in it has been tested, nor that an incompatible future API change is adapted automatically.
- Authenticated `harness.transport.describe` must advertise a supported native Remote format. Missing discovery, conflicting formats or no supported carrier are rejected before entering a workspace.

The code includes supported earlier-session normalization, theme defaults for missing font fields, and terminal duplex-stream compatibility for the bounded legacy paths it still recognizes. Those paths do not translate arbitrary Harness versions or make a runtime supported because a version string looks familiar. DSH `0.3.0-rc.4` serves Session V4 records; the plugin passes current records through and does not downgrade them for older clients.

## Native UI and access boundaries

The plugin reuses native workspace, session, conversation, history, model and permission UI. Actual operations depend on Host modules, negotiated capabilities and a fixed allowlist. An installed plugin is not automatically remotely operable: only permitted plugin routes and APIs can cross the bridge.

- Files use official scoped read APIs or an authorized file-viewer provider.
- Workspace upload is a separate bounded operation to the Host-validated session workspace root, never an arbitrary remote path or overwrite API.
- Native terminals run as the Host user and are separate from Agent approval. The Host-local switch, device ownership and connection input rights apply.
- Loopback preview permits only explicit Host-local `127.0.0.1` HTTP/WS ports. Its local preview URL belongs to the computer running the client plugin, not an arbitrary browser device.
- Remote cannot change this plugin's own access settings. Native desktop actions, arbitrary services and unknown endpoints are not exposed.

## Network requirements

The current connection is direct HTTP/WS LAN transport with a shared token and Noise IK. The Host listener defaults to disabled; when enabled, its default bind address and port are `0.0.0.0:59290`. The firewall must allow the intended local network. There is no automatic public relay fallback.

Discovery and the WebSocket upgrade carry no credential; the shared token is proved inside the Noise handshake, so passive LAN observers cannot read it. Generated connection URLs carry the Host identity key fingerprint; the client verifies it before revealing the token proof, so a URL from a trusted channel anchors first contact. Manual entry or older URLs without the fingerprint remain TOFU. Use a trusted network and a trusted token-delivery channel. See [network](<network.md>) and [encryption](<end-to-end-encryption.md>).

## Validation boundaries

Source-level compatibility, package ranges, local tests and successful builds do not establish cross-computer acceptance. Real target versions, Windows/macOS/Linux permissions, reconnect after sleep, long-lived sessions and complex development previews require their own runtime verification. This document does not claim that those combinations have all passed.

For `0.3.0-rc.4`, local verification covers plugin activation and the Remote DSH modal on an isolated Web profile, a LAN connection between two isolated Windows instances, remote workspace listing, switching the client UI into Remote mode, and the follow-up Remote calls observed on the Host. Full conversation turns (no model was configured in the test Host), real cross-computer links, Desktop and reconnect scenarios remain unverified. Remote operations that require Host-local desktop, account, device-hub or plugin-event capabilities remain outside the fixed allowlist by design.

## Evidence

[Package ranges and development versions](<../packages/plugin/package.json>) · [capability checks](<../packages/plugin/src/client-capabilities.ts>) · [native bridge](<../packages/plugin/src/harness-remote-bridge.ts>) · [terminal compatibility](<../packages/plugin/src/terminal-carrier-compat.ts>) · [LAN transport](<../packages/plugin/src/lan-transport.ts>)

[中文版](<compatibility.zh.md>)
