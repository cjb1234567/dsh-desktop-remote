/**
 * Built-in collector used by the packaged DSH Desktop Remote plugin.
 *
 * This shared client upload token is intentionally shipped in the public
 * plugin bundle so manual log upload and feedback work without extra setup.
 * It can only submit diagnostic batches/feedback to the collector; it cannot
 * read stored data or administer Cloudflare. The admin token and deployment
 * credentials remain local development-only values in .env.development.
 */
export const DEFAULT_DIAGNOSTICS_UPLOAD_URL = "https://dsh-diag-collector.chenjinbo123.workers.dev/upload"
export const DEFAULT_DIAGNOSTICS_UPLOAD_TOKEN = "Fk1oTc1XCSn4BAnPxcxkFiQII4oLEv49koUXo762yoo"
