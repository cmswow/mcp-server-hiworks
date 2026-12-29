# 하이웍스 계정을 이 PC에 등록한다. 비밀번호는 화면에 보이지 않고, 암호화되어 저장된다.
$ErrorActionPreference = 'Stop'
$user = (Read-Host '하이웍스 메일 주소 (예: name@company.com)').Trim()
Write-Host 'OTP 로그인을 쓰면 하이웍스 비밀번호 대신 [메일 환경설정 > POP3/SMTP]의 메일 전용 비밀번호를 입력하세요.'
$pw = Read-Host '비밀번호 (입력해도 화면에 표시되지 않습니다)' -AsSecureString
if (-not $user -or $pw.Length -eq 0) { Write-Host '입력이 비어 있어 저장하지 않았습니다.'; exit 1 }
$dir = Join-Path $env:USERPROFILE '.hiworks-mail'
New-Item -ItemType Directory -Force $dir | Out-Null
@{ username = $user; password = (ConvertFrom-SecureString $pw) } | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $dir 'credential.json')
Write-Host '저장했습니다. 연결을 확인합니다...'
node (Join-Path $PSScriptRoot 'server.mjs') --check
exit $LASTEXITCODE
