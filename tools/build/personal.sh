#!/usr/bin/env bash
# Runs a build with the sources in private/*.json handed to its user as their own (src/scrapers/personal.ts):
#   tools/build/personal.sh npm run apk:local
# For the owner's devices only: never publish what it makes. The file is put back afterwards, whatever happens.
set -euo pipefail
cd "$(dirname "$0")/../.."
target=src/scrapers/personal.ts
[ $# -gt 0 ] || { echo "Say what to build, e.g. $0 npm run apk:local" >&2; exit 1; }
git diff --quiet HEAD -- "$target" || { echo "$target has changes; put it back first" >&2; exit 1; }
kept=$(mktemp)
cp "$target" "$kept"
trap 'cp "$kept" "$target"; rm -f "$kept"' EXIT
node - "$target" <<'JS'
const fs = require('fs'), file = process.argv[2];
const sources = fs.readdirSync('private').filter((f) => f.endsWith('.json')).flatMap((f) => {
  const v = JSON.parse(fs.readFileSync(`private/${f}`, 'utf8'));
  return [v].flat().filter((s) => s && s.id && s.search && s.results);
});
if (!sources.length) throw new Error('No sources in private/*.json');
const text = fs.readFileSync(file, 'utf8'), empty = 'PERSONAL_SOURCES: ScraperDef[] = [];';
if (!text.includes(empty)) throw new Error(`${file} is not as expected`);
fs.writeFileSync(file, text.replace(empty, () => `PERSONAL_SOURCES: ScraperDef[] = ${JSON.stringify(sources)};`));
console.log(`Personal build with: ${sources.map((s) => s.name).join(', ')}`);
JS
"$@"
