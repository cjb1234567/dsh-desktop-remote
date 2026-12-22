import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { access, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

// tsc does not remove outputs for deleted sources. Prune orphaned compiled
// modules (including retired external-agent adapters) before packaging.
async function pruneOrphanedOutputs(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = join(directory, entry.name)
    if (entry.isDirectory()) {
      await pruneOrphanedOutputs(target)
      continue
    }
    const relative = target.slice(join(root, 'dist').length + 1)
    if (['index.js', 'index.js.map', 'client.js', 'client.github.js'].includes(relative)) continue
    const source = relative.replace(/(?:\.d\.ts(?:\.map)?|\.js(?:\.map)?)$/, '.ts')
    if (source === relative) continue
    try { await access(join(root, 'src', source)) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      await rm(target)
    }
  }
}
await pruneOrphanedOutputs(join(root, 'dist'))

// Also remove historical rc.2 output names, even if a stale checkout retained them.
await Promise.all(
  ['api-proxy-switch', 'harness-api-bridge', 'harness-api-history', 'remote-api-proxy']
    .flatMap(name => ['.js', '.js.map', '.d.ts', '.d.ts.map'].map(extension =>
      rm(join(root, 'dist', `${name}${extension}`), { force: true }),
    )),
)

async function buildBundle(options) {
  const result = await build({ ...options, write: false })
  for (const file of result.outputFiles) {
    // esbuild includes physical dependency locations in module headers and
    // CommonJS wrapper keys (used only to find the module's initializer).
    // Keep committed JS identical across pnpm isolated and hoisted installs;
    // source maps retain the actual paths used by this build for debugging.
    const content = file.path.endsWith('.js')
      ? file.text
        .replace(/^([ \t]*\/\/ )(?:.*\/)?node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(.+)$/gm, '$1node_modules/$2')
        .replace(/^([ \t]*")(?:[^"\r\n]*\/)?node_modules\/(?:\.pnpm\/[^/"\r\n]+\/node_modules\/)?([^"\r\n]+)("\([^\r\n)]*\) \{)$/gm, '$1node_modules/$2$3')
      : file.contents
    await mkdir(dirname(file.path), { recursive: true })
    await writeFile(file.path, content)
  }
}

await buildBundle({
  entryPoints: [join(root, 'src/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  sourcemap: true,
  outfile: join(root, 'dist/index.js'),
  // The installed profile only carries the plugin's regular dependencies;
  // DSH's optional peers are not guaranteed to exist on disk. Keep the first-party
  // runtime package (and its transitive DSH imports) self-contained instead of
  // leaving a bare import that makes the Host entry fail to load on a fresh
  // Desktop start. schemastery is a regular dependency above, so it may stay
  // external just like qrcode/ws. Inline werift so Desktop's generation
  // validator never walks its `buffer` dependency (Node resolves that name to a
  // builtin id rather than a path).
  external: ['@deepseek-ai/schemastery', '@roamhq/wrtc', 'qrcode', 'ws'],
  // Inlined CommonJS dependencies require Node builtins lazily. A lexical
  // require keeps esbuild's __require working in pure ESM without a global shim.
  banner: {
    js: 'import { createRequire as __dshCreateRequire } from "node:module";\nconst require = __dshCreateRequire(import.meta.url);',
  },
})

for (const [moduleId, outfile] of [
  ['dsh-desktop-remote', 'client.js'],
  ['dsh-desktop-remote', 'client.github.js'],
]) {
  await buildBundle({
    entryPoints: [join(root, 'src/client.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    minifySyntax: true,
    define: {
      DSH_DESKTOP_REMOTE_CLIENT_MODULE_ID: JSON.stringify(moduleId),
    },
    outfile: join(root, 'dist', outfile),
  })
}
