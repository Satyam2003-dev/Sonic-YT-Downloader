# Uploads a YouTube cookies.txt to Vercel as YTDLP_COOKIES (base64) and redeploys.
# Fixes "Sign in to confirm you're not a bot" on the hosted site.
#
# Usage (from the project folder):
#   powershell -ExecutionPolicy Bypass -File scripts\set-vercel-cookies.ps1 -CookiesFile "C:\Users\you\Downloads\www.youtube.com_cookies.txt"
#
# Export the file with the "Get cookies.txt LOCALLY" browser extension while logged in to youtube.com
# (preferably a spare account, in an incognito window that you then close without logging out).

#   Or run it with no -CookiesFile: it uses the newest *cookies*.txt in your Downloads folder.

param(
  [string]$CookiesFile
)

$ErrorActionPreference = 'Stop'

if (-not $CookiesFile) {
  $downloads = Join-Path $env:USERPROFILE 'Downloads'
  $found = Get-ChildItem -Path $downloads -Filter '*cookies*.txt' -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $found) {
    Write-Error "No *cookies*.txt file found in $downloads. Export it first with the 'Get cookies.txt LOCALLY' extension while logged in on youtube.com."
  }
  $CookiesFile = $found.FullName
  Write-Host "Using cookies file: $CookiesFile"
}

if (-not (Test-Path $CookiesFile)) { Write-Error "File not found: $CookiesFile" }
$text = [IO.File]::ReadAllText((Resolve-Path $CookiesFile))
if ($text -notmatch 'youtube\.com') { Write-Error 'This file has no youtube.com cookies. Export it while on youtube.com.' }
if ($text -notmatch '(__Secure-3PSID|SAPISID|LOGIN_INFO)') {
  Write-Warning 'No YouTube login cookies found - were you logged in when exporting? Continuing anyway.'
}

$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text))

Write-Host 'Saving YTDLP_COOKIES to Production (overwrites any old value)...'
$b64 | npx --yes vercel@latest env add YTDLP_COOKIES production --force --sensitive
if ($LASTEXITCODE -ne 0) { Write-Error 'vercel env add failed.' }

Write-Host 'Redeploying...'
npx --yes vercel@latest deploy --prod --yes
Write-Host 'Done. Open https://sonic-yt-downloader.vercel.app and try a video again.'
