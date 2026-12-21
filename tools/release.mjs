import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile, copyFile, chmod, rm, readdir } from 'node:fs/promises'
import { join, resolve, dirname, basename } from 'node:path'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const dest = resolve('release')
const folder = '大云屋工作台-' + pkg.version
const files = join(dest, folder)
const prefix = join(dest, 'cloudhouse-workbench-' + pkg.version)
const macArchive = prefix + '-macOS.zip'
const winArchive = prefix + '-Windows.zip'
const linuxArchive = prefix + '-Linux-Web.zip'
const isWin = process.platform === 'win32'
const npmBin = isWin ? 'npm.cmd' : 'npm'

const hash = async path => createHash('sha256').update(await readFile(path)).digest('hex')
const toLF = text => text.replace(/\r\n/g, '\n')
const toCRLF = text => text.replace(/\r?\n/g, '\r\n')

function findPython() {
  const candidates = isWin ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']]
  for (const [cmd, ...prefix] of candidates) {
    try {
      execFileSync(cmd, [...prefix, '--version'], { stdio: 'ignore' })
      return { cmd, prefix }
    } catch {}
  }
  throw new Error('Python 3 is required to package UTF-8 ZIP archives')
}

function renderTemplate(template, replacements) {
  let output = template
  for (const [token, value] of Object.entries(replacements)) {
    output = output.replaceAll(token, value)
  }
  if (/@[A-Z0-9_]+@/.test(output)) {
    throw new Error('Unreplaced template placeholder detected')
  }
  return output
}

// npm pack drops symlinked content, which would ship a plugin without its skills.
async function assertBundled(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isSymbolicLink()) {
      throw new Error('技能仍是软链接，npm pack 会丢弃其内容。先运行 npm run sync:skills：' + path)
    }
    if (entry.isDirectory()) await assertBundled(path)
  }
}

await assertBundled('skills')
await mkdir(join(files, 'scripts'), { recursive: true })
const file = execFileSync(npmBin, ['pack', '--silent', '--ignore-scripts',
  '--cache', '.local/npm-cache', '--pack-destination', files], { encoding: 'utf8' }).trim()
if (file !== pkg.name + '-' + pkg.version + '.tgz') throw new Error('Unexpected package filename')
const python = findPython()
const tokens = async archive => ({
  '@PACKAGE_NAME@': pkg.name,
  '@PACKAGE_FILE@': archive,
  '@SHA256@': await hash(join(files, archive)),
})

const shell = await readFile('tools/install-desktop.sh', 'utf8')
for (const target of ['安装大云屋工作台.command', 'install-web.sh']) {
  const command = join(files, target)
  await writeFile(command, toLF(renderTemplate(shell, await tokens(file))), 'utf8')
  if (!isWin) {
    await chmod(command, 0o755)
    execFileSync('sh', ['-n', command])
  }
}

const ps1Path = join(files, 'scripts', 'install-desktop.ps1')
const ps1Content = toCRLF(renderTemplate(await readFile('tools/install-desktop.ps1', 'utf8'), await tokens(file)))
// UTF-8 with BOM is required by Windows PowerShell 5.1 to parse non-ASCII literals reliably.
await writeFile(ps1Path, '\ufeff' + ps1Content, 'utf8')

const batTemplate = await readFile('tools/install-desktop.bat', 'utf8')
const winEntries = [
  { name: '安装大云屋工作台.bat', action: 'install', target: 'desktop' },
  { name: '卸载大云屋工作台.bat', action: 'remove', target: 'desktop' },
  { name: '安装大云屋工作台-Web.bat', action: 'install', target: 'web' },
]
for (const entry of winEntries) {
  const batContent = toCRLF(renderTemplate(batTemplate, {
    '@DEFAULT_ACTION@': entry.action,
    '@DEFAULT_TARGET@': entry.target,
  }))
  await writeFile(join(files, entry.name), batContent, 'utf8')
}

// The extracted ZIP is for members, not a source checkout. Keep the installation
// and use guide, without development commands or dangling links into the tarball.
const guide = (await readFile('README.md', 'utf8'))
  .replace(/## 目录\n[\s\S]*?(?=## 安装\n)/, '')
  .replace(/## 开发与验收\n[\s\S]*?(?=## 卸载\n)/, '')
  .replace(/## 贡献\n[\s\S]*?(?=## 许可证\n)/, '')
  .replace(/\[([^\]]+)\]\((?:skills\/[^)]+|LICENSE)\)/g, '$1')
await writeFile(join(files, 'README.md'), guide, 'utf8')

async function packArchive(targetZip, entries) {
  // A clean archive with an explicit file list prevents stale and local files from
  // being included, even if an earlier release folder is reused.
  const staging = await mkdtemp(join(dest, '.archive-'))
  try {
    const zip = join(staging, 'bundle.zip')
    for (const entry of entries) {
      const target = join(staging, folder, entry)
      await mkdir(dirname(target), { recursive: true })
      await copyFile(join(files, entry), target)
    }
    // Info-ZIP on macOS can omit the UTF-8 filename flag. zipfile preserves
    // executable permission bits and marks Chinese path components as UTF-8.
    execFileSync(python.cmd, [...python.prefix, '-B', '-m', 'zipfile', '-c', zip, folder], { cwd: staging })
    execFileSync(python.cmd, [...python.prefix, '-B', '-m', 'zipfile', '-t', zip])
    await copyFile(zip, targetZip)
  } finally {
    await rm(staging, { force: true, recursive: true })
  }
}

await packArchive(macArchive, [file, '安装大云屋工作台.command', 'README.md'])
await packArchive(linuxArchive, [file, 'install-web.sh', 'README.md'])
await packArchive(winArchive, [
  file,
  '安装大云屋工作台.bat',
  '卸载大云屋工作台.bat',
  '安装大云屋工作台-Web.bat',
  join('scripts', 'install-desktop.ps1'),
  'README.md',
])

console.log('安装目录', files)
console.log('源码版插件 SHA-256', await hash(join(files, file)))
const checksums = await Promise.all([macArchive, winArchive, linuxArchive].map(async path =>
  await hash(path) + '  ' + basename(path) + '\n'))
await writeFile(join(dest, 'SHA256SUMS-' + pkg.version + '.txt'), checksums.join(''))
console.log(checksums.join(''))
