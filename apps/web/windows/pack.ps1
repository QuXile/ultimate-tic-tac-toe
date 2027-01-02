param([switch]$Release)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
[Environment]::CurrentDirectory = $PWD.Path
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

function New-GameArchive($Path, $Files) {
    $zip = [IO.Compression.ZipArchive]::new([IO.File]::Create($Path), 'Create')
    try {
        foreach ($name in $Files.Keys | Sort-Object) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $Files[$name], $name)
        }
    } finally {
        $zip.Dispose()
    }
}

function Get-GameDigest($Path) {
    $hash = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($Path)
    try {
        return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '')
    } finally {
        $stream.Dispose()
        $hash.Dispose()
    }
}

$node = (Get-Command node.exe).Source
if ((& $node -p "process.arch") -ne 'x64') { throw 'Build with Node.js for Windows x64.' }
$license = Join-Path (Split-Path -Parent $node) 'LICENSE'
$runtime = Get-GameDigest $node
$out = New-Item -ItemType Directory -Force -Path 'build/windows'
$bundle = Join-Path $out.FullName 'game.zip'
$exe = Join-Path $out.FullName 'Ultimate-Tic-Tac-Toe.exe'
$web = @{}
$server = @{ 'server.mjs' = 'build/lan/server.js'; 'ws-LICENSE.txt' = 'node_modules/ws/LICENSE' }
$dist = (Resolve-Path -LiteralPath 'dist').Path
foreach ($file in Get-ChildItem -LiteralPath $dist -Recurse -File) {
    $path = $file.FullName.Substring($dist.Length + 1).Replace('\', '/')
    $web[$path] = $file.FullName
    $server["dist/$path"] = $file.FullName
}
$windows = @{ 'Node-LICENSE.txt' = $license; "$runtime/node.exe" = $node }
New-GameArchive $bundle ($server + $windows)

& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
    /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "/win32icon:$PSScriptRoot\game.ico" `
    "/resource:$bundle,game.zip" "/out:$exe" "$PSScriptRoot\Launcher.cs"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Write-Host $exe

if ($Release) {
    $version = & $node -p "require('./package.json').version"
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $dest = (New-Item -ItemType Directory -Force -Path "../../release/v$version").FullName
    $app = [IO.Path]::GetFileName($exe)
    Copy-Item -LiteralPath $exe -Destination $dest -Force
    $readme = @{ 'README.md' = '../../README.md'; 'design.md' = '../../design.md' }
    foreach ($file in Get-ChildItem -LiteralPath '../../docs' -File) {
        $readme["docs/$($file.Name)"] = $file.FullName
    }
    New-GameArchive "$dest/uttt-windows.zip" ($readme + @{
        $app = $exe
        'Node-LICENSE.txt' = $license
        'ws-LICENSE.txt' = 'node_modules/ws/LICENSE'
        'THIRD-PARTY-NOTICES.txt' = 'dist/THIRD-PARTY-NOTICES.txt'
    })
    New-GameArchive "$dest/uttt-server.zip" ($server + $readme)
    New-GameArchive "$dest/uttt-web-static.zip" $web
    $hashes = foreach ($name in $app, 'uttt-windows.zip', 'uttt-server.zip', 'uttt-web-static.zip') {
        (Get-GameDigest "$dest/$name").ToLowerInvariant() + "  $name"
    }
    [IO.File]::WriteAllLines("$dest/SHA256SUMS.txt", $hashes, [Text.Encoding]::ASCII)
    Write-Host $dest
}
