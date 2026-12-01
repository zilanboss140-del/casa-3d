# Remove túneis cloudflared órfãos que apontam para o hub (ficam se o hub for fechado à força)
param([int]$Port = 8090)
Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.CommandLine -like "*127.0.0.1:$Port*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
