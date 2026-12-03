param([Parameter(Mandatory = $true)][string]$Bundle)

$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
$bundlePath = (Resolve-Path -LiteralPath $Bundle).Path
$version = (Get-Content (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (-not (Test-Path -LiteralPath (Join-Path $bundlePath 'JotLite.exe') -PathType Leaf)) {
    throw 'A built JotLite bundle is required.'
}
$release = [IO.Directory]::CreateDirectory((Join-Path $project 'release')).FullName
$toolsPath = [IO.Directory]::CreateDirectory((Join-Path $release 'installer-tools')).FullName
$bootstrapper = Join-Path $toolsPath 'MicrosoftEdgeWebview2Setup.exe'
$nsisVersion = '3.13'
$compiler = Join-Path $toolsPath "nsis-$nsisVersion/makensis.exe"

function Get-InstallerDependency($uri, $destination) {
    if (Test-Path -LiteralPath $destination -PathType Leaf) { return }
    $partial = $destination + '.' + [guid]::NewGuid().ToString() + '.partial'
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $partial
        [IO.File]::Move($partial, $destination)
    } finally { [IO.File]::Delete($partial) }
}

if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    $nsisPackage = Join-Path $toolsPath "nsis-$nsisVersion.zip"
    Get-InstallerDependency "https://downloads.sourceforge.net/project/nsis/NSIS%203/$nsisVersion/nsis-$nsisVersion.zip" $nsisPackage
    Expand-Archive -LiteralPath $nsisPackage -DestinationPath $toolsPath -Force
}
Get-InstallerDependency 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' $bootstrapper
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security')
$signature = Get-AuthenticodeSignature -LiteralPath $bootstrapper
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft Corporation') {
    throw 'The WebView2 Runtime bootstrapper signature could not be verified.'
}

$uninstallList = Join-Path $toolsPath ((Split-Path $bundlePath -Leaf) + '-uninstall.nsh')
$deleteFiles = foreach ($file in Get-ChildItem -LiteralPath $bundlePath -File -Recurse) {
    $relative = $file.FullName.Substring($bundlePath.Length + 1)
    '  Delete "$INSTDIR\' + $relative.Replace('$', '$$') + '"'
}
$removeFolders = foreach ($folder in Get-ChildItem -LiteralPath $bundlePath -Directory -Recurse |
        Sort-Object { $_.FullName.Length } -Descending) {
    $relative = $folder.FullName.Substring($bundlePath.Length + 1)
    '  RMDir "$INSTDIR\' + $relative.Replace('$', '$$') + '"'
}
[IO.File]::WriteAllLines($uninstallList, [string[]]($deleteFiles + $removeFolders), [Text.UTF8Encoding]::new($true))

$setup = Join-Path $release "JotLite-$version-win-x64-Setup.exe"
$partialSetup = Join-Path $release ([guid]::NewGuid().ToString() + '-Setup.partial.exe')
try {
    & $compiler '/INPUTCHARSET' 'UTF8' "/DAPP_VERSION=$version" "/DAPP_BUNDLE=$bundlePath" `
        "/DAPP_ICON=$(Join-Path $project 'webview2/JotLite.ico')" `
        "/DSETUP_ICON=$(Join-Path $project 'webview2/Setup.ico')" `
        "/DWEBVIEW2_SETUP=$bootstrapper" "/DUNINSTALL_FILES=$uninstallList" "/DSETUP_PATH=$partialSetup" `
        (Join-Path $project 'webview2/installer.nsi')
    if ($LASTEXITCODE -ne 0) { throw "NSIS compilation failed ($LASTEXITCODE)." }
    Move-Item -LiteralPath $partialSetup -Destination $setup -Force
    Write-Output $setup
} finally { [IO.File]::Delete($partialSetup) }
