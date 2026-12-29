# Build after npm ci and npm run build-vite on Windows x64.
# This preview only changes the editor. Only use the matching native runtime.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/..").Path
Set-Location $root
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
if ($version -ne '2.5.1-cut.1') { throw 'Review the upstream runtime before cutting the next version.' }
$upstream = '529798f6f4560ecb7b151dae53ed5ec99c5c8212'
$cache = New-Item -ItemType Directory -Force release/cut-input
$installer = Join-Path $cache 'original.exe'
$sha = 'fec845c2e8e58233dd582ca4990b7c8dcedc524b603d903e7c4b0ae52244f603'
if (!(Test-Path $installer)) {
    Invoke-WebRequest 'https://github.com/getopenscreen/openscreen/releases/download/v2.5.1-rc.1/Openscreen.Setup.2.5.1-rc.1-x64.exe' -OutFile $installer
}
if ((Get-FileHash $installer).Hash -ne $sha) { throw 'Wrong native distribution' }
# Extract the embedded 7z payload without running the vendor installer.
$payload = Join-Path $cache 'payload.7z'
node -e "const fs=require('node:fs'), data=fs.readFileSync(process.argv[1]), pos=data.indexOf(Buffer.from('377abcaf271c','hex')); if(pos<0) throw Error('payload missing'); fs.writeFileSync(process.argv[2],data.subarray(pos))" $installer $payload
if ($LASTEXITCODE) { throw 'No payload' }
7z x $payload "-o$cache" 'resources/electron/native/bin/win32-x64/*' 'resources/THIRD-PARTY-LICENSES.txt' -y
if ($LASTEXITCODE -gt 1) { throw 'Native extraction failed' }
$runtime = Join-Path $cache 'resources/electron/native/bin/win32-x64'
if (!(Test-Path "$runtime/compositor_view.node") -or !(Test-Path "$runtime/wgc-capture.exe")) { throw 'Missing runtime' }
if (Test-Path electron/native/bin/win32-x64) { throw 'Use a fresh checkout to avoid mixing native libraries' }
New-Item -ItemType Directory -Force electron/native/bin,build-licenses | Out-Null
Copy-Item -Recurse $runtime electron/native/bin/
Copy-Item "$cache/resources/THIRD-PARTY-LICENSES.txt" build-licenses/
# The DLLs in this exact upstream release are built from the same commit.
# Check the actual source trees, since a checkout resets source file mtimes.
git fetch --depth 1 https://github.com/getopenscreen/openscreen.git refs/tags/v2.5.1-rc.1
if ($LASTEXITCODE) { throw 'Cannot verify native sources' }
git diff --exit-code $upstream -- crates electron/native
if ($LASTEXITCODE) { throw 'Native sources differ from the pinned tag' }
(Get-Item electron/native/bin/win32-x64/compositor_view.node).LastWriteTime = Get-Date
npx electron-builder --win --dir --x64 --config.npmRebuild=false --config.electronDist=node_modules/electron/dist --publish never
if ($LASTEXITCODE) { throw 'Packaging failed' }
$folder = "release/$version/win-unpacked"
if (!(Test-Path "$folder/OpenScreen Cut.exe")) { throw 'Missing executable' }
$zip = "OpenScreen-Cut-$version-win-x64.zip"
if (Test-Path "release/$zip") { throw 'Archive already exists' }
7z a -tzip "release/$zip" "./$folder/*" -mx=5
if ($LASTEXITCODE) { throw 'Cannot build ZIP' }
$hash = (Get-FileHash "release/$zip").Hash.ToLowerInvariant()
Set-Content -Encoding ascii "release/$zip.sha256" "$hash  $zip"
