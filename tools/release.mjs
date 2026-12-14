import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile, copyFile, chmod, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const dest = resolve('release')
const folder = '大云屋工作台-' + pkg.version
const files = join(dest, folder)
const command = join(files, '安装大云屋工作台.command')
const archive = join(dest, folder + '-macOS.zip')
const hash = async path => createHash('sha256').update(await readFile(path)).digest('hex')
await mkdir(files, { recursive: true })
const file = execFileSync('npm', ['pack', '--silent', '--ignore-scripts',
  '--cache', '.local/npm-cache', '--pack-destination', files], { encoding: 'utf8' }).trim()
if (file !== pkg.name + '-' + pkg.version + '.tgz') throw new Error('Unexpected package filename')
const checksum = await hash(join(files, file))
const installer = (await readFile('tools/install-desktop.sh', 'utf8'))
  .replace('@PACKAGE_NAME@', pkg.name).replace('@PACKAGE_FILE@', file).replace('@SHA256@', checksum)
await writeFile(command, installer)
await chmod(command, 0o755)
// The extracted ZIP is for members, not a source checkout. Keep the installation
// and use guide, without development commands or dangling links into the tarball.
const guide = (await readFile('README.md', 'utf8'))
  .replace(/## 目录\n[\s\S]*?(?=## 安装\n)/, '')
  .replace(/## 开发与验收\n[\s\S]*?(?=## 卸载\n)/, '')
  .replace(/## 贡献\n[\s\S]*?(?=## 许可证\n)/, '')
  .replace(/\[([^\]]+)\]\((?:skills\/[^)]+|LICENSE)\)/g, '$1')
await writeFile(join(files, 'README.md'), guide)
execFileSync('sh', ['-n', command])

// A clean archive with an explicit file list prevents stale and local files from
// being included, even if an earlier release folder is reused.
const staging = await mkdtemp(join(dest, '.archive-'))
try {
  const zip = join(staging, 'macOS.zip')
  await mkdir(join(staging, folder))
  for (const entry of [file, '安装大云屋工作台.command', 'README.md']) {
    await copyFile(join(files, entry), join(staging, folder, entry))
  }
  // Info-ZIP on macOS can omit the UTF-8 filename flag. zipfile preserves
  // executable permission bits and marks both Chinese path components as UTF-8.
  execFileSync('python3', ['-B', '-m', 'zipfile', '-c', zip, folder], { cwd: staging })
  execFileSync('python3', ['-B', '-m', 'zipfile', '-t', zip])
  await copyFile(zip, archive)
} finally {
  await rm(staging, { force: true, recursive: true })
}
console.log('安装目录', files)
console.log('npm SHA-256', checksum)
console.log('ZIP SHA-256', await hash(archive))
