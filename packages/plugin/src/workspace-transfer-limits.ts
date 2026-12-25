/** Two MiB raw leaves room for base64 and the RPC envelope under the 4 MiB secure-message cap. */
export const WORKSPACE_UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024

/** Only verified direct paths receive the larger budget; unknown paths fail closed. */
export function workspaceUploadMaxBytes(mode: string | undefined): number {
  return mode === 'LAN' || mode === 'P2P' ? 1024 * 1024 * 1024 : 20 * 1024 * 1024
}
