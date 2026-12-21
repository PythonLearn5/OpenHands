#Requires -Version 5.1
<#
.SYNOPSIS
    停止本地运行的 Agent Canvas 技术栈。
    本脚本是 scripts/agent-canvas-stop.sh 的 Windows / PowerShell 等价实现。

.DESCRIPTION
    可停掉用下列任一方式启动的栈：
      node bin/agent-canvas.mjs [--host HOST] [--port PORT]
      agent-canvas [--host HOST] [--port PORT]
      npm run dev [-- --port PORT]

    与 bash 版的差异（Windows 语义所致，非疏漏）：
      - Windows 没有 SIGTERM。bash 版靠向启动器发 SIGTERM，让启动器把自己的 SIGINT /
        SIGTERM / SIGHUP 处理级联给 agent-server、automation、ingress。PowerShell 无法
        向分离进程投递该信号，因此这里改用「按进程树终止」：taskkill /T 先礼，再
        taskkill /T /F 强制连子进程一起结束。先礼一步只在启动器有控制台窗口可关时才
        真正等于 SIGTERM；用 scripts/agent-canvas-start.ps1 隐藏启动的栈收不到，
        此时直接走强杀（子进程仍是启动器的后代，进程树能覆盖）。
      - bash 版用 fuser -k 回收端口；这里用 Get-NetTCPConnection 查到 OwningProcess 后
        逐个按树强杀，该 cmdlet 不可用时退回解析 netstat -ano。

    环境变量（与 bash 版同名）：
      OH_STOP_PORTS  需要回收的端口，空格分隔，默认 "5174 18000 18001"
                     （ingress、agent-server、automation）
      OH_CANVAS_SAFE_STATE_DIR 状态目录，用于清理 pid 文件

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\agent-canvas-stop.ps1

.EXAMPLE
    $env:OH_STOP_PORTS = "8000 18000 18001"; .\scripts\agent-canvas-stop.ps1
#>

# taskkill 在「没有窗口可关」「进程已退出」时会写 stderr 并返回非 0，而这些是本脚本的
# 正常分支。$ErrorActionPreference='Stop' 会把原生命令的 stderr 升级为终止错误并中断脚本，
# 所以这里用 Continue，改由各步的显式退出码判断控制流程。
$ErrorActionPreference = 'Continue'

# Well-known ports: ingress, agent-server, automation. Override with OH_STOP_PORTS.
if ($env:OH_STOP_PORTS) {
    $Ports = @($env:OH_STOP_PORTS -split '\s+' | Where-Object { $_ })
}
else {
    $Ports = @('5174', '18000', '18001')
}

# Process patterns that identify a Canvas launcher. 与 bash 版 PATTERN 保持一致。
$LauncherPattern = 'agent-canvas\.mjs|dev-with-automation\.mjs|dev-safe\.mjs|dev-static\.mjs'

# Get-NetTCPConnection 来自 NetTCPIP 模块，老环境可能没有；提前判定一次，
# 避免把「没有监听者」和「cmdlet 不可用」混为一谈。
$HasNetTcp = $null -ne (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue)

function Write-Log { param([string]$Message) Write-Host $Message }

# 找出仍在运行的 Canvas 启动器。用命令行匹配而非进程名，以覆盖 node.exe / 打包后的
# agent-canvas 等不同映像名；排除自身，避免匹配到调用本脚本的 shell。
function Get-LauncherProcess {
    Get-CimInstance -ClassName Win32_Process -ErrorAction SilentlyContinue |
        Where-Object {
            $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -match $LauncherPattern
        }
}

# 按进程树终止，返回 taskkill 退出码（0 = 请求确实送达）。
function Stop-ProcessTree {
    param(
        [Parameter(Mandatory = $true)][int]$ProcessId,
        [switch]$Force
    )
    $arguments = @('/T', '/PID', $ProcessId)
    if ($Force) { $arguments += '/F' }
    # stderr 丢弃：无窗口可关 / 进程已退出都是正常分支，不是失败。
    & taskkill.exe @arguments 2>$null | Out-Null
    return $LASTEXITCODE
}

# 查询某端口的监听者 pid 列表。
function Get-PortOwner {
    param([Parameter(Mandatory = $true)][string]$Port)
    $owners = @()
    if ($HasNetTcp) {
        $listeners = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$Port) -ErrorAction SilentlyContinue)
        foreach ($listener in $listeners) {
            # 跳过 System Idle (0) / System (4)：HTTP.sys 等内核共享监听会挂在这两个 pid 上，
            # 它们不是可回收的 Canvas 进程，绝不能强杀。
            if ($listener.OwningProcess -gt 4) { $owners += [int]$listener.OwningProcess }
        }
    }
    if ($owners.Count -eq 0) {
        # netstat 兜底：既覆盖 Get-NetTCPConnection 不可用，也覆盖它漏报的情况。
        # 取 LISTENING 行的最后一列作为 pid。
        $lines = & netstat.exe -ano 2>$null | Select-String -Pattern ":$Port\s.*LISTENING"
        foreach ($line in $lines) {
            $fields = ($line.ToString() -split '\s+')
            $candidate = 0
            if ([int]::TryParse($fields[-1], [ref]$candidate) -and $candidate -gt 4) { $owners += $candidate }
        }
    }
    return @($owners | Select-Object -Unique)
}

# 1) 先请求启动器退出；请求确实送达时最多等 15 秒。
$launchers = @(Get-LauncherProcess)
if ($launchers.Count -gt 0) {
    Write-Log "Stopping launcher: $($launchers.ProcessId -join ' ')"
    $requested = 0
    foreach ($launcher in $launchers) {
        if ((Stop-ProcessTree -ProcessId $launcher.ProcessId) -eq 0) { $requested += 1 }
    }
    # 只有真的投递到关闭请求时才等；否则等待毫无意义，直接进第 2 步强杀。
    if ($requested -gt 0) {
        for ($i = 1; $i -le 15; $i++) {
            Start-Sleep -Seconds 1
            if (@(Get-LauncherProcess).Count -eq 0) { break }
        }
    }
}
else {
    Write-Log 'No launcher process found.'
}

# 2) 强杀仍然存活的启动器（连子进程一起）。
$leftover = @(Get-LauncherProcess)
if ($leftover.Count -gt 0) {
    Write-Log "Force killing: $($leftover.ProcessId -join ' ')"
    foreach ($proc in $leftover) { [void](Stop-ProcessTree -ProcessId $proc.ProcessId -Force) }
}

# 3) 从孤儿进程手里把端口收回来。
foreach ($port in $Ports) {
    foreach ($owner in (Get-PortOwner -Port $port)) {
        [void](Stop-ProcessTree -ProcessId $owner -Force)
    }
}

# 4) 校验端口是否已释放。
Start-Sleep -Seconds 1
$still = @()
foreach ($port in $Ports) {
    if (@(Get-PortOwner -Port $port).Count -gt 0) { $still += $port }
}

# 栈已停，顺手清掉启动 pid 文件，免得留下指向已死进程的残留。
$UserHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
$StateDir = if ($env:OH_CANVAS_SAFE_STATE_DIR) { $env:OH_CANVAS_SAFE_STATE_DIR } else { Join-Path $UserHome '.openhands\agent-canvas' }
if ($still.Count -eq 0) {
    $pidFile = if ($env:OH_START_PID_FILE) { $env:OH_START_PID_FILE } else { Join-Path $StateDir 'agent-canvas.pid' }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
}

if ($still.Count -gt 0) {
    Write-Log "Still listening on: $($still -join ' ')"
    exit 1
}
Write-Log 'Agent Canvas stopped.'
