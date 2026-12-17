#!/usr/bin/env bash
# Quality of several settings on the genuine scans, one run after the other. usage: bench/screen.sh <set> <reference> "<save name> <variant> [options]"...
set=$1; ref=$2; shift 2
for arm in "$@"; do read -r save rest <<< "$arm"; rm -rf "bench/out/read/$save-tmp"
  pwsh -NoProfile -File bench/pin.ps1 P2 node bench/engine.mjs $rest --set "$set" --bare --quiet --save "$save" | head -1 | cut -c1-110
done
for arm in "$@"; do read -r save rest <<< "$arm"; echo "== $rest"; node bench/paired.ts "$ref" "$save" "^${set%%:*}-" | grep -E "nombres|valeur|normes|muet|MUET"; done
