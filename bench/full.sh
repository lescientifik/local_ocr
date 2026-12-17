#!/usr/bin/env bash
# Every series with one variant, in chunks under a minute, then the paired comparison with the original engine.
# usage: bench/full.sh <save name> <variant> [options]   (about 5 minutes: run it in the background; ends with "fini" or "ÉCHEC")
save=$1; shift
rm -rf "bench/out/read/$save" "bench/out/$save.paired.txt"
pwsh -NoProfile -File bench/pin.ps1 P2 node bench/series.mjs "$1" --save "$save" --pages 42 "${@:2}" > "bench/out/$save.txt" 2>&1 || { echo "ÉCHEC" | tee -a "bench/out/$save.txt"; exit 1; }
node bench/paired.ts baseline "$save" > "bench/out/$save.paired.txt"; echo fini | tee -a "bench/out/$save.txt"; cat "bench/out/$save.paired.txt"
