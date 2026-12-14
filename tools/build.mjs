import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { parse } from 'yaml'
import { categories } from '../src/catalog.js'

const root = new URL('../', import.meta.url)
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
const skills = await Promise.all(categories.map(async ({ skill }) => {
  const source = await readFile(new URL('skills/' + skill + '/SKILL.md', root), 'utf8')
  const header = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!header || !source.slice(header[0].length).trim()) throw new Error('Missing skill body: ' + skill)
  const { name, description, metadata } = parse(header[1])
  if (name !== skill || !description?.trim() || !metadata?.version) throw new Error('Invalid metadata: ' + skill)
  return { name, description, metadata }
}))
await mkdir(new URL('dist/', root), { recursive: true })
await writeFile(new URL('dist/skills.json', root), JSON.stringify(skills, null, 2) + '\n')

// DSH supplies React. Keep the entry self-contained on Web and Desktop, including
// locally served artwork, so no iframe bridge, extra HTTP routes or CDN are needed.
await build({
  entryPoints: ['src/client.jsx'], outfile: 'dist/client.js', bundle: true,
  format: 'cjs', platform: 'browser', target: 'es2022', charset: 'utf8',
  external: ['react'], loader: { '.css': 'text', '.svg': 'dataurl', '.webp': 'dataurl' },
  define: { __WORKBENCH_VERSION__: JSON.stringify(pkg.version) },
  banner: { js: 'window.__ModuleLoader__.load({id:' + JSON.stringify(pkg.name) +
    ',factory(require){const module={exports:{}};const exports=module.exports;' },
  footer: { js: 'return module.exports;}});' },
  minify: true,
})
