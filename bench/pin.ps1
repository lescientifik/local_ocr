# Run a command, and everything it starts, on chosen logical processors.
# usage: pwsh -NoProfile -File bench/pin.ps1 P|P2|P3|E node bench/engine.mjs ...
# P, P2, P3 = 2 performance cores with both hyperthreads (0x3C00, 0x3C000, 0xC0003); E = 4 efficiency cores of one cluster (0x3C). See bench/topology.ps1.
$masks = @{ P = 0x3C00; P2 = 0x3C000; P3 = 0xC0003; E = 0x3C }
(Get-Process -Id $PID).ProcessorAffinity = $masks[$args[0]]
$env:PIN_MASK = $masks[$args[0]]
$exe = $args[1]; $rest = @($args | Select-Object -Skip 2)
& $exe @rest
exit $LASTEXITCODE
