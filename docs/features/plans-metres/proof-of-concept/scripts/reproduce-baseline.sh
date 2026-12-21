#!/usr/bin/env bash
# Node 24, Git, Bash et tar. La base et tous les fichiers temporaires sont isolés.
set -euo pipefail
poc_dir=$(cd "$(dirname "$0")/.." && pwd)
repo_dir=$(git -C "$poc_dir" rev-parse --show-toplevel)
revision=890156e264a21f5fb2480cc4578f6efa0ac4a0b2
run_dir=$(mktemp -d)
mkdir "$run_dir/base" "$run_dir/tmp"
git -C "$repo_dir" archive "$revision" | tar -xf - -C "$run_dir/base"
cd "$run_dir/base"
[[ ! -e .env && ! -e data ]]
clean_node() {
  env -i PATH="$PATH" TMPDIR="$run_dir/tmp" HOST=127.0.0.1 DB_PATH=:memory: TZ=UTC LANG=C.UTF-8 node "$@"
}
clean_node -e "if (process.versions.node.split('.')[0] !== '24') process.exit(1)"
echo "Preuves EXP-001 dans $run_dir"
clean_node --test --test-reporter=tap > "$run_dir/baseline.tap"
grep -qx '# tests 47' "$run_dir/baseline.tap"
grep -qx '# pass 47' "$run_dir/baseline.tap"
count=0
while IFS= read -r -d '' file; do
  clean_node --check "$file"
  count=$((count + 1))
done < <(find src web scripts tests -type f \( -name '*.js' -o -name '*.mjs' \) -print0)
[[ $count -eq 58 ]]
clean_node scripts/build-preview.js
clean_node "$poc_dir/scripts/commercial-witness.mjs" "$run_dir/base" > "$run_dir/witness.json"
cmp "$run_dir/witness.json" "$poc_dir/results/EXP-001/commercial-witness.json"
