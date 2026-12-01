# Pára o hub do Comando Casa 3D e túneis cloudflared associados (só estes processos)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*hub\server.mjs*' -or $_.CommandLine -like '*hub/server.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
& "$PSScriptRoot\limpar.ps1"
