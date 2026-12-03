param([switch]$Installer)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression

$project = Split-Path $PSScriptRoot -Parent
$release = [IO.Directory]::CreateDirectory((Join-Path $project 'release')).FullName
$version = (Get-Content (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$name = 'JotLite-' + $version + '-win-x64-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff')
$bundle = Join-Path $release $name
$exe = Join-Path $bundle 'JotLite.exe'
$zipPath = Join-Path $release ($name + '.zip')
$sdkVersion = '1.0.4370.26'
$sdkCache = [IO.Directory]::CreateDirectory((Join-Path $release 'webview2-sdk')).FullName
$sdkPackage = Join-Path $sdkCache "microsoft.web.webview2.$sdkVersion.nupkg"

$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$nodeLicense = Join-Path (Split-Path $node -Parent) 'LICENSE'
& $node --disable-warning=ExperimentalWarning -e "const [major, minor] = process.versions.node.split('.').map(Number); if (process.arch !== 'x64' || major < 22 || (major === 22 && minor < 12)) process.exit(1); require('node:sqlite')"
if ($LASTEXITCODE -ne 0) { throw 'Windows x64 Node.js 22.12+ with node:sqlite is required.' }
if (-not (Test-Path -LiteralPath $nodeLicense -PathType Leaf)) { throw 'Node.js LICENSE is required beside node.exe.' }
if (-not (Test-Path -LiteralPath (Join-Path $project 'dist/index.html') -PathType Leaf)) { throw 'Run npm run build first.' }
if (-not (Test-Path -LiteralPath $sdkPackage -PathType Leaf)) {
    $sdkUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg"
    $download = $sdkPackage + '.' + [guid]::NewGuid().ToString() + '.partial'
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $sdkUrl -OutFile $download
        [IO.File]::Move($download, $sdkPackage)
    } finally { [IO.File]::Delete($download) }
}

function Copy-ProjectFile($relativePath) {
    $target = Join-Path $bundle $relativePath
    [IO.Directory]::CreateDirectory((Split-Path $target -Parent)) | Out-Null
    [IO.File]::Copy((Join-Path $project $relativePath), $target)
}

[IO.Directory]::CreateDirectory($bundle) | Out-Null
$sdk = [IO.Compression.ZipFile]::OpenRead($sdkPackage)
try {
    $sdkFiles = @{
        'lib/net462/Microsoft.Web.WebView2.Core.dll' = 'Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll' = 'Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll' = 'WebView2Loader.dll'
        'LICENSE.txt' = 'WebView2-LICENSE.txt'
        'NOTICE.txt' = 'WebView2-NOTICE.txt'
    }
    foreach ($entry in $sdkFiles.GetEnumerator()) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($sdk.GetEntry($entry.Key), (Join-Path $bundle $entry.Value))
    }
} finally { $sdk.Dispose() }

$framework = Join-Path ([Environment]::GetFolderPath('Windows')) 'Microsoft.NET/Framework64/v4.0.30319'
$csc = Join-Path $framework 'csc.exe'
$icon = Join-Path $project 'webview2/JotLite.ico'
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$exe" `
    "/win32manifest:$(Join-Path $project 'webview2/app.manifest')" "/win32icon:$icon" "/resource:$icon,JotLite.ico" `
    "/reference:$(Join-Path $bundle 'Microsoft.Web.WebView2.Core.dll')" `
    "/reference:$(Join-Path $bundle 'Microsoft.Web.WebView2.WinForms.dll')" `
    /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Web.Extensions.dll `
    /reference:System.Security.dll (Join-Path $project 'webview2/Program.cs') (Join-Path $project 'webview2/WindowChrome.cs')
if ($LASTEXITCODE -ne 0) { throw "WebView2 host compilation failed ($LASTEXITCODE)." }
[IO.File]::Copy((Join-Path $project 'webview2/app.config'), "$exe.config")

[IO.Directory]::CreateDirectory((Join-Path $bundle 'runtime')) | Out-Null
[IO.File]::Copy($node, (Join-Path $bundle 'runtime/node.exe'))
[IO.File]::Copy($nodeLicense, (Join-Path $bundle 'runtime/LICENSE'))
foreach ($file in @('webview2/bridge.js', 'webview2/worker.cjs', 'desktop/service.cjs',
        'electron/store.cjs', 'electron/webdav.cjs')) {
    Copy-ProjectFile $file
}
foreach ($directory in @('dist', 'electron/migrations')) {
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $project $directory) -File -Recurse) {
        Copy-ProjectFile $file.FullName.Substring($project.Length + 1)
    }
}

if ($Installer) {
    & (Join-Path $PSScriptRoot 'build-webview2-installer.ps1') -Bundle $bundle
    return
}

$partial = $zipPath + '.partial'
try {
    $archive = [IO.Compression.ZipFile]::Open($partial, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in Get-ChildItem -LiteralPath $bundle -File -Recurse) {
            $entry = $name + '/' + $file.FullName.Substring($bundle.Length + 1).Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $file.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $archive.Dispose() }
    [IO.File]::Move($partial, $zipPath)
    Write-Output $zipPath
} finally { [IO.File]::Delete($partial) }
