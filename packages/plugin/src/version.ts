/**
 * Version of the `dsh-desktop-remote` distribution.
 *
 * This is reported to the Server during device registration (`clientVersion`
 * in the Device Descriptor) and again in the WebSocket `hello` frame. The
 * Harness version is read separately from `host.describe` at runtime.
 * Keep it in sync with `packages/plugin/package.json` (`version`).
 * The repository's scripts/verify-dsh-plugin.mjs checks this against both
 * distribution manifests before release.
 */
export const PLUGIN_VERSION = '0.3.3-beta.1'
