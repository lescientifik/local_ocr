# Old benchmark pinned to 0xF000. This mask is two performance cores, not four efficiency cores: use bench/pin.ps1 E instead.
$p = Start-Process node -ArgumentList 'bench/run.mjs','tiny',$args[0],'4','1280','(0[0-7])_' -NoNewWindow -PassThru -RedirectStandardOutput bench/out/weak.txt
$p.ProcessorAffinity = 0xF000
$p.WaitForExit()
Get-Content bench/out/weak.txt
