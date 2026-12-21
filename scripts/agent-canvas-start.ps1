#Requires -Version 5.1
<#
.SYNOPSIS
    以后台（脱离当前终端）方式启动本地已构建的 Agent Canvas 技术栈。
    本脚本是 scripts/agent-canvas-start.sh 的 Windows / PowerShell 等价实现。

.DESCRIPTION
    面向 `npm run build` 之后的源码检出。启动器 node bin/agent-canvas.mjs 自己会拉起
    agent-server、automation 和 ingress，所以本脚本只负责四件事：
      1. 单实例保护（pid 文件 + 进程存活校验）
      2. ingress 端口被占用时快速失败
      3. 分离式启动，并把输出重定向到状态目录下的日志
      4. 轮询 ingress 端口直到就绪（首次运行要经 uvx 下载 agent-server，会更久）

    与 bash 版的唯一行为差异：Windows 的 Start-Process 不能把 stdout 与 stderr 合并写
    进同一个文件，因此额外产生 agent-canvas.err.log（bash 版是合并在 agent-canvas.log 里）。
    排障时两个文件都要看。

    环境变量与 bash 版完全同名，便于文档共用：
      OH_START_HOST                  绑定地址，默认 0.0.0.0
      OH_START_PORT                  ingress 端口，默认 5174
      OH_START_ALLOW_LAN_SESSION_KEY 非空时在非回环绑定上也注入 session key（谨慎使用）
      OH_CANVAS_SAFE_STATE_DIR       状态目录，默认 %USERPROFILE%\.openhands\agent-canvas
      OH_START_PID_FILE              默认 <状态目录>\agent-canvas.pid
      OH_START_LOG_FILE              默认 <状态目录>\agent-canvas.log
      LOCAL_BACKEND_API_KEY          固定 API key；未设置时启动器自行生成并持久化到
                                     <状态目录>\api-key.txt

    注意：$pid / $host 在 PowerShell 中是只读自动变量，脚本内一律使用别的变量名。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\agent-canvas-start.ps1

.EXAMPLE
    $env:OH_START_PORT = 8000; .\scripts\agent-canvas-start.ps1

.EXAMPLE
    $env:LOCAL_BACKEND_API_KEY = "my-stable-key"; .\scripts\agent-canvas-start.ps1
#>

$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $PSScriptRoot

$BindHost  = if ($env:OH_START_HOST) { $env:OH_START_HOST } else { '0.0.0.0' }
$BindPort  = if ($env:OH_START_PORT) { [int]$env:OH_START_PORT } else { 5174 }

# 与 bash 版 LAN_SESSION_KEY_ARGS 数组等价：仅在显式开启时追加该参数。
$LauncherArgs = @('bin/agent-canvas.mjs', '--host', $BindHost, '--port', $BindPort)
if ($env:OH_START_ALLOW_LAN_SESSION_KEY) {
    $LauncherArgs += '--allow-lan-session-key'
}

$UserHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$StateDir = if ($env:OH_CANVAS_SAFE_STATE_DIR) { $env:OH_CANVAS_SAFE_STATE_DIR } else { Join-Path $UserHome '.openhands\agent-canvas' }
$PidFile  = if ($env:OH_START_PID_FILE) { $env:OH_START_PID_FILE } else { Join-Path $StateDir 'agent-canvas.pid' }
$LogFile  = if ($env:OH_START_LOG_FILE) { $env:OH_START_LOG_FILE } else { Join-Path $StateDir 'agent-canvas.log' }
# stderr 单独落盘（Windows 限制，见上方说明）。
$ErrFile = "$LogFile.err.log"

function Write-Log { param([string]$Message) Write-Host $Message }

# Get-NetTCPConnection 来自 NetTCPIP 模块，老环境可能没有；提前判定一次，避免把
# 「没有监听者」当成 cmdlet 失败而走 netstat 兜底（就绪轮询会每秒跑一次 netstat）。
$HasNetTcp = $null -ne (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue)

# 判断端口是否已有监听。优先用 Get-NetTCPConnection，缺失时退回 netstat。
function Test-PortListening {
    param([Parameter(Mandatory = $true)][int]$Port)
    if ($HasNetTcp) {
        $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
        # pid 0/4 是 System Idle / System（HTTP.sys 等内核共享监听），不是 Canvas 进程，
        # 但端口确实已不可用，仍按「被占用」处理。
        return $listeners.Count -gt 0
    }
    $hits = & netstat.exe -ano 2>$null | Select-String -Pattern ":$Port\s.*LISTENING"
    return [bool]$hits
}

# pid 文件里的进程是否仍是 Canvas 启动器；顺带排除 pid 被无关进程复用的情况。
function Test-LauncherAlive {
    param([Parameter(Mandatory = $true)][int]$ProcessId)
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $proc) { return $false }
    return $proc.ProcessName -match '^(node|agent-canvas)$'
}

# --- 前置条件检查（缺失时快速失败，而不是把一个坏栈丢到后台）---
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
    Write-Log 'node is not on PATH. Install Node.js first.'
    exit 1
}
$LauncherScript = Join-Path $RootDir 'bin\agent-canvas.mjs'
if (-not (Test-Path -LiteralPath $LauncherScript)) {
    Write-Log "Launcher not found: $LauncherScript"
    Write-Log 'Expected a source checkout at the repository root.'
    exit 1
}

New-Item -ItemType Directory -Force -Path $StateDir | Out-Null

# 拒绝启动第二个实例。
if (Test-Path -LiteralPath $PidFile) {
    $oldPidText = (Get-Content -LiteralPath $PidFile -Raw -ErrorAction SilentlyContinue)
    $oldPid = 0
    if ($oldPidText -and [int]::TryParse($oldPidText.Trim(), [ref]$oldPid) -and (Test-LauncherAlive -ProcessId $oldPid)) {
        Write-Log "Already running (pid $oldPid). Stop it first: .\scripts\agent-canvas-stop.ps1"
        exit 1
    }
    Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
}

# ingress 端口已被占用时快速失败。
if (Test-PortListening -Port $BindPort) {
    Write-Log "Port $BindPort is already in use. Stop the other instance first."
    exit 1
}

# 分离式启动；$LauncherProc.Id 即 node 启动器的 pid（等价于 bash 的 $!）。
# Start-Process 的 -ArgumentList 需要脚本路径相对 -WorkingDirectory 可解析，故传仓库根。
$LauncherProc = Start-Process -FilePath 'node.exe' `
    -ArgumentList $LauncherArgs `
    -WorkingDirectory $RootDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $LogFile `
    -RedirectStandardError $ErrFile `
    -PassThru

Set-Content -LiteralPath $PidFile -Value $LauncherProc.Id -Encoding ascii -NoNewline
Write-Log "Starting Agent Canvas (pid $($LauncherProc.Id)) on ${BindHost}:${BindPort} ..."
Write-Log "Logs: $LogFile (stderr: $ErrFile)"

# 轮询 ingress 端口直到监听（最多约 60 秒）。
$Ready = $false
for ($i = 1; $i -le 60; $i++) {
    if (-not (Test-LauncherAlive -ProcessId $LauncherProc.Id)) {
        Write-Log 'Process exited early. Last log lines:'
        Get-Content -LiteralPath $LogFile -Tail 20 -ErrorAction SilentlyContinue
        Get-Content -LiteralPath $ErrFile -Tail 20 -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
        exit 1
    }
    if (Test-PortListening -Port $BindPort) {
        $Ready = $true
        break
    }
    Start-Sleep -Seconds 1
}

if ($Ready) {
    Write-Log "Ready: http://${BindHost}:${BindPort}/"
}
else {
    Write-Log "Not listening on $BindPort yet - it may still be starting. Follow: Get-Content -Wait `"$LogFile`""
}

# 显示实际生效的 API key。LOCAL_BACKEND_API_KEY 优先于持久化文件，所以先报它；
# 若只打印 api-key.txt，可能报出一个正在运行的栈其实没用过的 key。
if ($env:LOCAL_BACKEND_API_KEY) {
    Write-Log 'API key: from LOCAL_BACKEND_API_KEY'
}
elseif (Test-Path -LiteralPath (Join-Path $StateDir 'api-key.txt')) {
    Write-Log "API key: $((Get-Content -LiteralPath (Join-Path $StateDir 'api-key.txt') -Raw).Trim())"
}

if ($env:OH_START_ALLOW_LAN_SESSION_KEY) {
    Write-Log 'Session key injected into HTML (LAN opt-in) -- keep this port private.'
}
