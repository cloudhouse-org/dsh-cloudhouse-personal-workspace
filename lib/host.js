import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'cloudhouse-workbench'
export const inject = ['skills']

// Runtime registration is scoped by Cordis. Project skills still take priority,
// while an older user-level copy does not shadow the version shipped here.
export function apply(ctx) {
  const catalog = JSON.parse(readFileSync(new URL('../dist/skills.json', import.meta.url), 'utf8'))
  const definitions = catalog.map(({ name, description, metadata }) => {
    if (!/^cloudhouse-[a-z0-9-]+$/.test(name)) throw new Error('Invalid CloudHouse skill name')
    const path = fileURLToPath(new URL('../skills/' + name + '/SKILL.md', import.meta.url))
    const content = readFileSync(path, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
    if (!content || content.startsWith('---')) throw new Error('Invalid SKILL.md for ' + name)
    return {
      name, description, content, path, metadata, source: 'bundled',
      resourceBase: { kind: 'directory', path: dirname(path) },
      invocation: { modelInvocable: true, userInvocable: true },
    }
  })
  for (const definition of definitions) ctx.skills.register(definition)
}
