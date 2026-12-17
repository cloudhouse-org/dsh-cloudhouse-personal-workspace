# The release builder pins these values to the adjacent, tested tarball.
param(
  [ValidateSet('install', 'remove')]
  [string]$Action = 'install',
  [ValidateSet('desktop', 'web')]
  [string]$Target = 'desktop'
)

$ErrorActionPreference = 'Stop'
try {
  [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch {}

$Name = '@PACKAGE_NAME@'
$Filename = '@PACKAGE_FILE@'
$Expected = '@SHA256@'

function Fail([string]$Message) {
  [Console]::Error.WriteLine($Message)
  exit 1
}

function Resolve-DshHome {
  $raw = $env:DSH_HOME
  if ([string]::IsNullOrWhiteSpace($raw)) {
    return (Join-Path $env:USERPROFILE '.dsh')
  }
  $trimmed = $raw.Trim()
  if ($trimmed -eq '~') {
    return $env:USERPROFILE
  }
  if ($trimmed.StartsWith('~/') -or $trimmed.StartsWith('~\')) {
    return (Join-Path $env:USERPROFILE $trimmed.Substring(2))
  }
  return $trimmed
}

function Resolve-DesktopCli {
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_DESKTOP_CLI)) {
    if (Test-Path -LiteralPath $env:DSH_DESKTOP_CLI -PathType Leaf) {
      return $env:DSH_DESKTOP_CLI
    }
    Fail "环境变量 DSH_DESKTOP_CLI 指向的文件不存在：$($env:DSH_DESKTOP_CLI)"
  }

  $candidates = New-Object System.Collections.Generic.List[string]
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_DESKTOP_DIR)) {
    $candidates.Add($env:DSH_DESKTOP_DIR.Trim())
  }

  $uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($regRoot in $uninstallRoots) {
    try {
      $entries = Get-ItemProperty -Path $regRoot -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName -like 'DeepSeek Harness*' -and -not [string]::IsNullOrWhiteSpace($_.InstallLocation) }
      foreach ($entry in $entries) {
        $candidates.Add($entry.InstallLocation.Trim().TrimEnd('\', '/'))
      }
    } catch {}
  }

  if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
    $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness'))
    $candidates.Add((Join-Path $env:LOCALAPPDATA 'DeepSeek Harness'))
  }
  if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
    $candidates.Add((Join-Path $env:ProgramFiles 'DeepSeek Harness'))
  }

  foreach ($dir in ($candidates | Select-Object -Unique)) {
    if ([string]::IsNullOrWhiteSpace($dir)) { continue }
    $cli = Join-Path $dir 'resources\runtime\cli\bin\dsh.cmd'
    if (Test-Path -LiteralPath $cli -PathType Leaf) {
      return $cli
    }
  }

  foreach ($cmdName in @('dsh.cmd', 'dsh')) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source -and ($cmd.Source -like '*\resources\runtime\cli\bin\dsh.cmd')) {
      return $cmd.Source
    }
  }

  Fail '未找到 DeepSeek Harness 桌面版的内置命令（resources\runtime\cli\bin\dsh.cmd）。请确认已安装桌面版，或通过环境变量 DSH_DESKTOP_DIR 指定安装目录。'
}

function Resolve-WebCli {
  if (-not [string]::IsNullOrWhiteSpace($env:DSH_BIN)) {
    if (Test-Path -LiteralPath $env:DSH_BIN -PathType Leaf) {
      return $env:DSH_BIN
    }
    Fail "环境变量 DSH_BIN 指向的文件不存在：$($env:DSH_BIN)"
  }
  foreach ($cmdName in @('dsh.cmd', 'dsh.exe', 'dsh')) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) {
      return $cmd.Source
    }
  }
  Fail '未找到 dsh 命令。请确认已安装 DeepSeek Harness CLI 或在桌面端启用了“管理 dsh 命令…”，再重新运行。'
}

function Get-Sha256Hex([string]$Path) {
  return (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
}

$DshHome = Resolve-DshHome
$ProfileDir = Join-Path $DshHome ("profiles\$Target")

if ($Target -eq 'desktop') {
  $Cli = Resolve-DesktopCli
  $running = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue
  if ($running) {
    Fail '检测到 DeepSeek Harness 正在运行。请先保存工作，右键系统托盘中的 DeepSeek Harness 图标选择「退出 DeepSeek Harness」（仅点击窗口右上角 × 会最小化到托盘），完全退出后再重新运行。'
  }
  if (-not (Test-Path -LiteralPath (Join-Path $ProfileDir 'package.json') -PathType Leaf)) {
    Fail '请先启动一次 DeepSeek Harness，等主界面加载后从系统托盘完全退出，再重新运行。'
  }
} else {
  $Cli = Resolve-WebCli
  if ($Action -eq 'install' -and -not (Test-Path -LiteralPath (Join-Path $ProfileDir 'package.json') -PathType Leaf)) {
    & $Cli web --help | Out-Null
    if ($LASTEXITCODE -ne 0) {
      Fail '初始化 DSH Web 配置失败，请检查 dsh 命令是否可用。'
    }
  }
}

if ($Action -eq 'remove') {
  & $Cli plugin --profile $Target remove $Name
  if ($LASTEXITCODE -ne 0) {
    Fail '移除大云屋工作台失败，请检查上方输出。'
  }
  if ($Target -eq 'desktop') {
    Write-Output '大云屋工作台已从桌面版移除。原有会话与独立安装的 Skill 保留。'
  } else {
    Write-Output '大云屋工作台已从 DSH Web 移除。原有会话与独立安装的 Skill 保留。'
  }
  exit 0
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PackagePath = Join-Path $ScriptDir $Filename
if (-not (Test-Path -LiteralPath $PackagePath -PathType Leaf)) {
  $ParentDir = Split-Path -Parent $ScriptDir
  $PackagePath = Join-Path $ParentDir $Filename
}
if (-not (Test-Path -LiteralPath $PackagePath -PathType Leaf)) {
  Fail '找不到插件包。请先完整解压，再从解压后的目录运行。'
}

if ((Get-Sha256Hex $PackagePath) -ne $Expected) {
  Fail '插件包校验失败，请重新获取完整安装包。'
}

# pnpm records a file: reference, so the tarball must outlive the extracted ZIP folder.
$CacheDir = Join-Path $DshHome ("plugin-packages\$Name\$Expected")
New-Item -ItemType Directory -Path $CacheDir -Force | Out-Null
$CachedFile = Join-Path $CacheDir $Filename
if (-not (Test-Path -LiteralPath $CachedFile -PathType Leaf)) {
  Copy-Item -LiteralPath $PackagePath -Destination $CachedFile
}
if ((Get-Sha256Hex $CachedFile) -ne $Expected) {
  Fail '本地安装包缓存校验失败，已停止。'
}

if ($Target -eq 'desktop') {
  Write-Output '正在为 DeepSeek Harness 桌面版安装大云屋工作台…'
} else {
  Write-Output '正在为 DeepSeek Harness Web 安装大云屋工作台…'
}

& $Cli plugin --profile $Target add $CachedFile
if ($LASTEXITCODE -ne 0) {
  Fail '安装插件失败，请检查上方输出。'
}

$InstalledDir = Join-Path $ProfileDir ("node_modules\$Name")
if (-not (Test-Path -LiteralPath (Join-Path $InstalledDir 'dist\client.js') -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $InstalledDir 'dist\skills.json') -PathType Leaf)) {
  Fail '未能加载完整的插件文件，请检查安装输出。'
}
foreach ($skill in @('reimbursement-submit', 'attendance-push', 'wiki-standards', 'dev-readme')) {
  $skillPath = Join-Path $InstalledDir ("skills\cloudhouse-$skill\SKILL.md")
  if (-not (Test-Path -LiteralPath $skillPath -PathType Leaf)) {
    Fail "缺少技能 cloudhouse-$skill。"
  }
}

$Arch = 'x64'
if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { $Arch = 'arm64' }
$Bundled = Join-Path $InstalledDir "dist\lark\$Arch\lark-cli.exe"
if (-not (Test-Path -LiteralPath $Bundled -PathType Leaf)) { Fail '安装包缺少飞书 CLI，请下载完整的 Windows ZIP。' }
& $Bundled --version
if ($LASTEXITCODE -ne 0) { Fail '内置飞书 CLI 无法启动，请检查系统权限。' }
Write-Output '飞书 CLI 已就绪。首次使用请在工作台「环境与账号」中完成授权。'

if ($Target -eq 'desktop') {
  Write-Output '安装完成。重新打开 DeepSeek Harness，点击侧栏「大云屋工作台」。'
} else {
  Write-Output '安装完成。运行 dsh web 启动服务后，点击侧栏「大云屋工作台」。'
}
