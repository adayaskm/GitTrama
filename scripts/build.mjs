import { copyFile, mkdir } from 'node:fs/promises'
import { build } from 'esbuild'

await mkdir('dist', { recursive: true })
await Promise.all([
  build({
    entryPoints: { main: 'src/main.ts', preload: 'src/preload.ts' },
    outdir: 'dist', outExtension: { '.js': '.cjs' },
    bundle: true, platform: 'node', target: 'node24', format: 'cjs',
    external: ['electron'],
  }),
  build({
    entryPoints: ['src/renderer.tsx'], outfile: 'dist/renderer.js',
    bundle: true, platform: 'browser', target: 'chrome156', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  copyFile('src/index.html', 'dist/index.html'),
])
