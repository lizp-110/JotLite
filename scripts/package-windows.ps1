$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$project = Split-Path $PSScriptRoot -Parent
$runtime = Join-Path $project 'node_modules/electron/dist'
$manifest = Get-Content (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$exe = Join-Path $runtime 'electron.exe'
$reader = [IO.BinaryReader]::new([IO.File]::OpenRead($exe))
try {
    $reader.BaseStream.Position = 0x3c
    $peOffset = $reader.ReadInt32()
    $reader.BaseStream.Position = $peOffset + 4
    if ($reader.ReadUInt16() -ne 0x8664) { throw 'Expected the Windows x64 Electron runtime.' }
} finally {
    $reader.Dispose()
}

$release = [IO.Directory]::CreateDirectory((Join-Path $project 'release'))
$name = 'JotLite-' + $manifest.version + '-win-x64-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff')
$target = Join-Path $release.FullName ($name + '.zip')
$partial = Join-Path $release.FullName ([guid]::NewGuid().ToString() + '.partial')
$appPath = 'JotLite/resources/app/'

function Add-PackageFile($file, $entry) {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file, $entry,
        [IO.Compression.CompressionLevel]::Optimal) | Out-Null
}

try {
    $archive = [IO.Compression.ZipFile]::Open($partial, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in Get-ChildItem -LiteralPath $runtime -File -Recurse) {
            $entry = $file.FullName.Substring($runtime.Length + 1).Replace('\', '/')
            if ($entry -eq 'resources/default_app.asar') { continue }
            if ($entry -eq 'electron.exe') { $entry = 'JotLite.exe' }
            Add-PackageFile $file.FullName ('JotLite/' + $entry)
        }
        foreach ($folder in @('dist', 'electron/migrations')) {
            foreach ($file in Get-ChildItem -LiteralPath (Join-Path $project $folder) -File -Recurse) {
                $entry = $file.FullName.Substring($project.Length + 1).Replace('\', '/')
                Add-PackageFile $file.FullName ($appPath + $entry)
            }
        }
        foreach ($file in @('package.json', 'desktop/service.cjs', 'electron/main.cjs', 'electron/preload.cjs', 'electron/store.cjs', 'electron/webdav.cjs')) {
            Add-PackageFile (Join-Path $project $file) ($appPath + $file)
        }
    } finally {
        $archive.Dispose()
    }
    [IO.File]::Move($partial, $target)
    Write-Output $target
} finally {
    if ([IO.File]::Exists($partial)) { [IO.File]::Delete($partial) }
}
