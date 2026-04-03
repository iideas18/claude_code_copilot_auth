import { build } from 'esbuild'

// Build 1: Copilot proxy server (standalone, no dependency on restored source)
await build({
  entryPoints: ['src/copilot-proxy.mts'],
  bundle: true,
  outfile: 'dist/copilot-proxy.mjs',
  platform: 'node',
  target: 'node18',
  format: 'esm',
  sourcemap: true,
  external: ['openai', 'undici'],
  logLevel: 'info',
})

// Build 2: Copilot auth CLI tool
await build({
  entryPoints: ['src/copilot-auth-cli.mts'],
  bundle: true,
  outfile: 'dist/copilot-auth.mjs',
  platform: 'node',
  target: 'node18',
  format: 'esm',
  sourcemap: true,
  external: ['undici'],
  logLevel: 'info',
})

console.log('Build complete:')
console.log('  dist/copilot-proxy.mjs  — Local Anthropic-to-Copilot proxy server')
console.log('  dist/copilot-auth.mjs   — Copilot authentication CLI')
