import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { categories } from '../src/catalog.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = resolve(process.env.CLOUDHOUSE_SKILL_ROOT || join(root, '../cloudhouse-skill'))
const check = process.argv.includes('--check')

// Only the workflow files, never tenant defaults or local outputs.
const types = { scripts: /\.py$/, references: /\.md$/, templates: /\.(xml|md)$/ }
async function resources(base) {
  const files = ['SKILL.md']
  for (const [dir, allowed] of Object.entries(types)) {
    const entries = await readdir(join(base, dir), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const file of entries) {
      if (file.isFile() && !file.name.startsWith('.') && allowed.test(file.name))
        files.push(join(dir, file.name))
    }
  }
  return files.sort()
}

const changes = []
async function compare(input, path) {
  const data = await readFile(input, 'utf8')
  if (/\b(?:ou_|oc_)[a-z0-9]{20,}|\b(?:tbl|fld|rec)[a-zA-Z0-9]{8,}\b|\/Users\/[^/]+\//.test(data))
    throw new Error('Remove personal or tenant identifiers before bundling: ' + input)
  const prev = await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (data !== prev) changes.push({ path, data })
}
for (const { skill, id } of categories) {
  const src = join(source, id === 'development' ? 'cloudhouse-dev' : 'cloudhouse-lark', skill)
  const dest = join(root, 'skills', skill)
  const files = await resources(src)
  for (const file of await resources(dest)) {
    if (!files.includes(file)) throw new Error('Review obsolete resource before sync: ' + join(dest, file))
  }
  for (const file of files) await compare(join(src, file), join(dest, file))
  console.log(skill, files.length, 'files')
}
// Share the same offline regressions in both working trees, outside the plugin.
await compare(join(source, 'tests/test_workflows.py'), join(root, 'test/test_workflows.py'))
if (check && changes.length) throw new Error('Out of sync: ' + changes.map(c => c.path).join(', '))
for (const { path, data } of changes) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, data)
}
console.log('Updated', changes.length, 'files')
