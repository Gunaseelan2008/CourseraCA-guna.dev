$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$extDir = Join-Path $repoRoot 'coursera-quiz-extension'
$releaseDir = Join-Path $repoRoot 'release'
$csPath = Join-Path $PSScriptRoot 'CourseraCASetup.cs'
$icoPath = Join-Path $PSScriptRoot 'app.ico'
$pngPath = Join-Path $extDir 'assets\icon128.png'
$stageDir = Join-Path $env:TEMP ('cqa_pkg_stage_' + [Guid]::NewGuid().ToString('N'))
$zipPath = Join-Path $env:TEMP ('cqa_extension_' + [Guid]::NewGuid().ToString('N') + '.zip')
$androidZip = Join-Path $releaseDir 'CourseraCA-guna.dev-Android-Mises.zip'
$outExe = Join-Path $releaseDir 'CourseraCA-guna.dev-Setup.exe'

try {
    New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

    # 1. Build valid Vista+ PNG-in-ICO file directly from assets/icon128.png
    $pngBytes = [System.IO.File]::ReadAllBytes($pngPath)
    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)
    # ICONDIR header
    $bw.Write([uint16]0)   # Reserved
    $bw.Write([uint16]1)   # Type: Icon
    $bw.Write([uint16]1)   # Count: 1 image
    # ICONDIRENTRY
    $bw.Write([byte]128)   # Width (128px)
    $bw.Write([byte]128)   # Height (128px)
    $bw.Write([byte]0)     # Color palette
    $bw.Write([byte]0)     # Reserved
    $bw.Write([uint16]1)   # Planes
    $bw.Write([uint16]32)  # Bit count
    $bw.Write([uint32]$pngBytes.Length)
    $bw.Write([uint32]22)  # Offset to image data (6 + 16)
    # PNG payload
    $bw.Write($pngBytes)
    $bw.Flush()
    [System.IO.File]::WriteAllBytes($icoPath, $ms.ToArray())
    $bw.Dispose()
    $ms.Dispose()

    # 2. Stage clean runtime extension files only (no node_modules, dist, tests, scripts)
    Copy-Item -Path (Join-Path $extDir 'manifest.json') -Destination (Join-Path $stageDir 'manifest.json') -Force
    Copy-Item -Path (Join-Path $extDir 'assets') -Destination (Join-Path $stageDir 'assets') -Recurse -Force
    Copy-Item -Path (Join-Path $extDir 'src') -Destination (Join-Path $stageDir 'src') -Recurse -Force

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
    [System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)

    # Save Android-compatible Mises/Kiwi Browser zip alongside the Windows .exe
    Copy-Item -Path $zipPath -Destination $androidZip -Force

    # 3. Locate built-in .NET Framework 4.x C# compiler
    $cscCandidates = @(
        'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe',
        'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
    )
    $csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $csc) {
        throw 'Could not locate .NET Framework csc.exe compiler.'
    }

    & $csc /nologo /target:winexe /optimize+ /platform:anycpu `
        /r:System.Windows.Forms.dll `
        /r:System.Drawing.dll `
        /r:System.IO.Compression.dll `
        /r:System.IO.Compression.FileSystem.dll `
        /win32icon:"$icoPath" `
        /resource:"$zipPath",extension.zip `
        /out:"$outExe" `
        "$csPath"

    if ($LASTEXITCODE -ne 0) {
        throw "csc.exe compilation failed with exit code $LASTEXITCODE"
    }

    $exeKB = [Math]::Round((Get-Item $outExe).Length / 1KB, 1)
    $zipKB = [Math]::Round((Get-Item $androidZip).Length / 1KB, 1)
    Write-Host "Built Windows installer: $outExe ($exeKB KB)"
    Write-Host "Built Android Mises/Kiwi zip: $androidZip ($zipKB KB)"
}
finally {
    if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force -ErrorAction SilentlyContinue }
}
