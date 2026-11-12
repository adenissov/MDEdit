# Polls the TCP table every ~10 ms and prints (JSON lines) every connection to or from port 445
# that was not present at start. Used by P5 to see whether a document makes Windows contact an SMB host.
param([int]$Seconds = 30, [string]$Out = "")
$props = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
function snap { $props.GetActiveTcpConnections() | Where-Object { $_.RemoteEndPoint.Port -eq 445 } | ForEach-Object { "$($_.LocalEndPoint)|$($_.RemoteEndPoint)" } }
$base = @{}; foreach ($c in snap) { $base[$c] = 1 }
$seen = @{}
$sw = [Diagnostics.Stopwatch]::StartNew()
$t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
if ($Out) { Set-Content -Path $Out -Value "" }
while ($sw.ElapsedMilliseconds -lt $Seconds * 1000) {
  foreach ($c in snap) {
    if (-not $base.ContainsKey($c) -and -not $seen.ContainsKey($c)) {
      $seen[$c] = 1
      $line = (@{ t = $t0 + $sw.ElapsedMilliseconds; conn = $c } | ConvertTo-Json -Compress)
      if ($Out) { Add-Content -Path $Out -Value $line } else { $line }
    }
  }
  Start-Sleep -Milliseconds 10
}
