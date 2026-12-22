#!/usr/bin/env bash
# Runs a heavy command without taking over the computer:  tools/build/gentle.sh <command> [args...]
#
# Gradle's own limits (plugins/withGradleMemory.js) do not reach the native C++ compile, which starts
# one compiler per CPU it can see. Here everything the command starts shares one cgroup and gets:
#   - half of the physical cores (the rest never run any of it), at the lowest priority
#   - half of the memory; past that the build is killed, not the browser
#   - idle disk priority
set -euo pipefail
[ $# -gt 0 ] || { echo "usage: $0 <command> [args...]" >&2; exit 2; }

# The CPU threads of the last half of the physical cores, e.g. "3,4,5,9,10,11" on a 6-core with SMT.
cpus=$(lscpu -p=CPU,SOCKET,CORE | awk -F, '!/^#/ { k=$2","$3; if (!(k in seen)) { seen[k]=n++ } cpu[NR]=$1; core[NR]=seen[k] }
  END { half=int(n/2); for (i in cpu) if (core[i] >= half) s=s (s?",":"") cpu[i]; print s }')
total_mb=$(awk '/^MemTotal/ { print int($2/1024) }' /proc/meminfo)
max_mb=$((total_mb / 2))

run=(taskset -c "$cpus" ionice -c 3 nice -n 19 "$@")
if systemd-run --user --scope --quiet true 2>/dev/null; then
  echo "gentle: CPUs $cpus, at most ${max_mb} MB of memory" >&2
  exec systemd-run --user --scope --quiet -p CPUWeight=10 -p MemoryMax="${max_mb}M" -p MemorySwapMax=512M -- "${run[@]}"
fi
echo "gentle: CPUs $cpus; no systemd user session, so memory is not capped" >&2
exec "${run[@]}"
