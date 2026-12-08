$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Check-Native([string]$Step) {
    if ($LASTEXITCODE -ne 0) { throw "$Step failed ($LASTEXITCODE)." }
}

$deno = (Get-Command deno.exe -ErrorAction Stop).Source
python -m pip install "pyinstaller==6.22.3" "yt-dlp[default]" imageio-ffmpeg
Check-Native 'Python dependencies'

python -m PyInstaller --noconfirm --clean --onedir --windowed --name StillMusic `
    --collect-data imageio_ffmpeg --add-binary "$deno;bin" app.py
Check-Native 'Windows app build'

python -m PyInstaller --noconfirm --clean --onefile --console --name StillMusicWorker `
    --collect-all yt_dlp --collect-all yt_dlp_ejs worker.py
Check-Native 'YouTube worker build'
Copy-Item '.\dist\StillMusicWorker.exe' '.\dist\StillMusic\StillMusicWorker.exe' -Force

& '.\dist\StillMusic\StillMusicWorker.exe' --version
Check-Native 'Packaged worker smoke test'

$iscc = Get-Command ISCC.exe -ErrorAction SilentlyContinue
$compiler = if ($iscc) { $iscc.Source } else { Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe' }
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Inno Setup 6 compiler (ISCC.exe) was not found.' }
& $compiler '.\StillMusic.iss'
Check-Native 'Installer build'
