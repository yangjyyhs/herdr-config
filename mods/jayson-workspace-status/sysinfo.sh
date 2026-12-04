#!/bin/sh
# System stats for the status bar (macOS, built-in tools only, no sudo).
# Prints "key<TAB>value" lines. "sysinfo.sh full" adds the details dialog's data.
#   cpu       total CPU %, a 1-second sample from iostat (user + sys)
#   mem_used  bytes: app memory + wired + compressed (like Activity Monitor)
#   mem_total bytes (hw.memsize)
#   gpu       GPU "Device Utilization %" from IOAccelerator
export LC_ALL=C
PATH=/usr/bin:/bin:/usr/sbin:/sbin

# CPU: the second iostat line is the last second; the first is since boot.
iostat -c 2 -w 1 -n 0 2>/dev/null | awk 'NR==4 { printf "cpu\t%d\n", $1 + $2 }'

# Memory, from vm_stat pages.
mem_total=$(sysctl -n hw.memsize)
vm_stat | awk -v total="$mem_total" '
  /page size of/ { for (i = 1; i <= NF; i++) if ($i == "of") ps = $(i + 1) }
  { v = $NF; sub(/\.$/, "", v) }
  /^Anonymous pages/ { anon = v }
  /^Pages purgeable/ { purg = v }
  /^Pages wired down/ { wired = v }
  /^Pages occupied by compressor/ { comp = v }
  /^File-backed pages/ { cache = v }
  END {
    app = anon - purg; if (app < 0) app = 0
    printf "mem_used\t%.0f\nmem_total\t%s\n", (app + wired + comp) * ps, total
    printf "mem_app\t%.0f\nmem_wired\t%.0f\nmem_comp\t%.0f\nmem_cache\t%.0f\n", app * ps, wired * ps, comp * ps, cache * ps
  }'

# GPU (Apple Silicon AGX accelerator).
ioreg -r -d 1 -c IOAccelerator 2>/dev/null | awk '
  match($0, /"Device Utilization %"=[0-9]+/) { s = substr($0, RSTART, RLENGTH); sub(/.*=/, "", s); if (!gpu) gpu = s; found = 1 }
  match($0, /"Renderer Utilization %"=[0-9]+/) { s = substr($0, RSTART, RLENGTH); sub(/.*=/, "", s); if (!rend) rend = s }
  match($0, /"Tiler Utilization %"=[0-9]+/) { s = substr($0, RSTART, RLENGTH); sub(/.*=/, "", s); if (!tiler) tiler = s }
  match($0, /"In use system memory"=[0-9]+/) { s = substr($0, RSTART, RLENGTH); sub(/.*=/, "", s); if (!gmem) gmem = s }
  /"model" = / && !model { s = $0; sub(/.*"model" = "/, "", s); sub(/".*/, "", s); model = s }
  /"gpu-core-count" = / && !cores { s = $0; sub(/.*= /, "", s); cores = s }
  END {
    if (found) printf "gpu\t%d\n", gpu
    if (rend != "") printf "gpu_renderer\t%d\n", rend
    if (tiler != "") printf "gpu_tiler\t%d\n", tiler
    if (gmem != "") printf "gpu_mem\t%s\n", gmem
    if (model != "") printf "gpu_model\t%s\n", model
    if (cores != "") printf "gpu_cores\t%s\n", cores
  }'

[ "$1" = "full" ] || exit 0

printf 'ncpu\t%s\n' "$(sysctl -n hw.ncpu)"
printf 'pcores\t%s\n' "$(sysctl -n hw.perflevel0.logicalcpu 2>/dev/null)"
printf 'ecores\t%s\n' "$(sysctl -n hw.perflevel1.logicalcpu 2>/dev/null)"
printf 'chip\t%s\n' "$(sysctl -n machdep.cpu.brand_string 2>/dev/null)"
sysctl -n vm.loadavg | awk '{ printf "load\t%s %s %s\n", $2, $3, $4 }'
# 1 normal, 2 warning, 4 critical
printf 'pressure\t%s\n' "$(sysctl -n kern.memorystatus_vm_pressure_level 2>/dev/null)"
memory_pressure -Q 2>/dev/null | awk -F': ' '/free percentage/ { sub(/%/, "", $2); printf "mem_free_pct\t%s\n", $2 }'
# "total = 3072.00M  used = 1868.19M  free = 1203.81M  (encrypted)"
sysctl -n vm.swapusage | awk '{ printf "swap\t%s\t%s\n", $3, $6 }'
# Top processes: %CPU, RSS (KB), pid, owner's uid, name (-c: the executable name only).
# The details dialog offers Quit only on the person's own processes (uid below).
printf 'uid\t%s\n' "$(id -u)"
ps -Acro pcpu=,rss=,pid=,uid=,comm= | head -5 | awk '{ c = $1; r = $2; p = $3; u = $4; $1 = $2 = $3 = $4 = ""; sub(/^ +/, ""); printf "top_cpu\t%s\t%s\t%s\t%s\t%s\n", c, r, p, u, $0 }'
ps -Acmo pcpu=,rss=,pid=,uid=,comm= | head -5 | awk '{ c = $1; r = $2; p = $3; u = $4; $1 = $2 = $3 = $4 = ""; sub(/^ +/, ""); printf "top_mem\t%s\t%s\t%s\t%s\t%s\n", c, r, p, u, $0 }'
