# Affinity and processor time of every process descended from the given one, as JSON.
param([int]$Root)
$all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine
$ids = [System.Collections.Generic.List[int]]::new(); $ids.Add($Root)
for ($i = 0; $i -lt $ids.Count; $i++) { foreach ($p in $all) { if ($p.ParentProcessId -eq $ids[$i] -and $p.ProcessId -ne $PID -and -not $ids.Contains([int]$p.ProcessId)) { $ids.Add([int]$p.ProcessId) } } }
$rows = foreach ($p in $all) { if ($ids.Contains([int]$p.ProcessId) -and $p.Name -like 'chrome*') {
  $q = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
  if ($q) { [pscustomobject]@{ type = ($p.CommandLine -match '--type=([\w-]+)') ? $Matches[1] : 'browser'; mask = [long]$q.ProcessorAffinity; cpu = $q.CPU } }
} }
ConvertTo-Json @($rows) -Compress
