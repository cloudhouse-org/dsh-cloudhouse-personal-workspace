"""Build per-OS npm archives from a shared plugin and pinned official CLI releases."""
import hashlib
import io
from pathlib import Path
import shutil
import sys
import tarfile
import urllib.request
import zipfile

VERSION = '1.0.101'
CHECKSUMS = {
    'darwin-amd64': 'c87827a0fc615465d40a891b21cc1699da882bd567691b1a757fe2cbb4865c2b',
    'darwin-arm64': 'c59d07d9de7e3179c29129c2d5334abc6820b2ae656d99f60b0a653c835e58d8',
    'windows-amd64': '3263e8368bd24c8ec523cd4757b23cff0c8c78de11d9b77cf7eb41c7d22bffde',
    'windows-arm64': 'bb8528320d4af5ff1b284ca20f82a7e4c077f99646d0c20f1335fc4e6bdef888',
    'linux-amd64': '39bdfb5e290bd81061117b66d994f2cdf160a23139ee7bb2e01301c4e3253334',
    'linux-arm64': '0d464632c2ab595c454de36f42f0d85d7e2f26dbc5254cd863effaabc0fcba8a',
}
cache = Path('.local/lark-cli')
cache.mkdir(parents=True, exist_ok=True)


def download(target):
    suffix = 'zip' if target.startswith('windows') else 'tar.gz'
    name = f'lark-cli-{VERSION}-{target}.{suffix}'
    archive = cache / name
    if not archive.exists():
        url = f'https://github.com/larksuite/cli/releases/download/v{VERSION}/{name}'
        with urllib.request.urlopen(url, timeout=90) as response, archive.with_suffix('.part').open('wb') as dest:
            shutil.copyfileobj(response, dest)
        archive.with_suffix('.part').replace(archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != CHECKSUMS[target]:
        raise ValueError(f'飞书 CLI 校验失败，请删除 {archive} 后重试')
    if suffix == 'zip':
        with zipfile.ZipFile(archive) as z:
            return 'lark-cli.exe', z.read('lark-cli.exe'), z.read('LICENSE')
    with tarfile.open(archive) as t:
        return 'lark-cli', t.extractfile('lark-cli').read(), t.extractfile('LICENSE').read()


def append(archive, path, content, mode):
    member = tarfile.TarInfo('package/dist/lark/' + path)
    member.size = len(content)
    member.mode = mode
    archive.addfile(member, io.BytesIO(content))


def copy_plugin(package, release, platform):
    # Keep synced sources untouched. Only the distribution has a bundled CLI.
    for item in package:
        source = package.extractfile(item) if item.isfile() else None
        if item.name.endswith('/SKILL.md'):
            content = source.read()
            if b'"lark-cli"' in content.split(b'\n---', 1)[0]:
                executable = 'lark-cli.exe' if platform == 'windows' else 'lark-cli'
                note = (
                    '> 本插件附带飞书 CLI。若会话环境找不到兼容的 lark-cli，请从本 SKILL.md 所在目录'
                    f'解析 `../../dist/lark/<架构>/{executable}`（x64 或 arm64）。'
                    '运行飞书命令及相关 Python 脚本时，仅将该目录加入本次命令的 PATH，'
                    '不要修改系统配置。使用前核实当前身份和任务所需授权。\n\n'
                )
                content = content.replace(b'\n# ', b'\n' + note.encode() + b'# ', 1)
            item.size = len(content)
            source = io.BytesIO(content)
        release.addfile(item, source)


original = Path(sys.argv[1])
for platform, output in zip(['darwin', 'windows', 'linux'], sys.argv[2:]):
    with tarfile.open(original) as package, tarfile.open(output, 'w:gz', compresslevel=5) as release:
        copy_plugin(package, release, platform)
        for cpu, dest in [('amd64', 'x64'), ('arm64', 'arm64')]:
            name, binary, license_text = download(f'{platform}-{cpu}')
            append(release, f'{dest}/{name}', binary, 0o755)
        append(release, 'LICENSE', license_text, 0o644)
