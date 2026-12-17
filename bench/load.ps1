# Who uses the processor right now? Share of one logical processor over a few seconds, biggest first. Read only.
$a = @{}; Get-Process | ForEach-Object { $a[$_.Id] = $_.CPU }; Start-Sleep 4
$now = Get-Process | Where-Object { $a.ContainsKey($_.Id) } | ForEach-Object { [pscustomobject]@{ Id = $_.Id; Name = $_.Name; Pct = [math]::Round(($_.CPU - $a[$_.Id]) / 4 * 100) } } | Sort-Object Pct -Descending
"total $(($now | Measure-Object Pct -Sum).Sum) % d'un processeur ; " + (($now | Select-Object -First 5 | ForEach-Object { "$($_.Name) $($_.Pct)" }) -join ', ')
