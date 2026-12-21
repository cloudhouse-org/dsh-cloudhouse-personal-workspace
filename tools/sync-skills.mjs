import { readFile, readdir, mkdir, writeFile, lstat, readlink, rm, symlink } from 'node:fs/promises'
import { resolve, join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { categories } from '../src/catalog.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = resolve(process.env.CLOUDHOUSE_SKILL_ROOT || join(root, '../cloudhouse-skill'))
const check = process.argv.includes('--check')
const link = process.argv.includes('--link')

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

const isLink = async path => (await lstat(path).catch(() => null))?.isSymbolicLink() ?? false

function assertClean(input, data) {
  if (/\b(?:ou_|oc_)[a-z0-9]{20,}|\b(?:tbl|fld|rec)[a-zA-Z0-9]{8,}\b|\/Users\/[^/]+\//.test(data))
    throw new Error('Remove personal or tenant identifiers before bundling: ' + input)
}

const targets = categories.map(({ skill, id }) => ({
  skill,
  src: join(source, id === 'development' ? 'cloudhouse-dev' : 'cloudhouse-lark', skill),
  dest: join(root, 'skills', skill),
}))
// Share the same offline regressions in both working trees, outside the plugin.
const regression = { src: join(source, 'tests', 'test_workflows.py'), dest: join(root, 'test', 'test_workflows.py') }

if (link) {
  // Development only: edit the source repository and let the plugin read it in place.
  for (const { src } of targets) {
    for (const file of await resources(src)) assertClean(join(src, file), await readFile(join(src, file), 'utf8'))
  }
  assertClean(regression.src, await readFile(regression.src, 'utf8'))
  for (const { src, dest } of [...targets, regression]) {
    const target = relative(dirname(dest), src)
    if (await isLink(dest) && await readlink(dest) === target) continue
    await rm(dest, { recursive: true, force: true })
    await symlink(target, dest)
    console.log('linked', dest)
  }
  console.log('技能已链接到源仓库。打包前请运行 npm run sync:skills 生成实体文件。')
} else {
  const linked = []
  for (const { dest } of [...targets, regression]) if (await isLink(dest)) linked.push(dest)
  if (check && linked.length) {
    throw new Error('技能仍是软链接，npm pack 会丢弃其内容。打包前请运行 npm run sync:skills：' + linked.join(', '))
  }
  for (const dest of linked) await rm(dest, { recursive: true, force: true })

  const changes = []
  async function compare(input, path) {
    const data = await readFile(input, 'utf8')
    assertClean(input, data)
    const prev = await readFile(path, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (data !== prev) changes.push({ path, data })
  }
  for (const { skill, src, dest } of targets) {
    const files = await resources(src)
    for (const file of await resources(dest)) {
      if (!files.includes(file)) throw new Error('Review obsolete resource before sync: ' + join(dest, file))
    }
    for (const file of files) await compare(join(src, file), join(dest, file))
    console.log(skill, files.length, 'files')
  }
  await compare(regression.src, regression.dest)
  if (check && changes.length) throw new Error('Out of sync: ' + changes.map(c => c.path).join(', '))
  for (const { path, data } of changes) {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  }
  console.log('Updated', changes.length, 'files')
}
