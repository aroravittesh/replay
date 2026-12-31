#!/bin/bash
# Measures Replay two ways against a running app:
#   REGRESSION  - plant known bugs, expect Replay to CATCH them
#   RESILIENCE  - make cosmetic UI changes, expect Replay to NOT false-alarm
# Prereqs: a learned baseline (tests/baseline-<host>.json), the app running, and .env with its login/reset.
# Usage:  bash scripts/measure-aurex.sh  <app-source-dir>  <baseline-file>  <rebuild-command>
# Example (Aurex): bash scripts/measure-aurex.sh ~/wealthscope tests/baseline-localhost-4200.json "cd ~/wealthscope/Frontend && ng build --configuration development"
set -u
APP="${1:?app source dir}"; BASE="${2:?baseline file}"; REBUILD="${3:?rebuild command}"
pass=0; total=0
run(){ npx tsx --env-file=.env run.ts "$BASE" 2>/dev/null | grep -c '^FAIL'; }
rebuild(){ bash -c "$REBUILD" >/dev/null 2>&1; }
restore(){ git -C "$APP" checkout -q -- . ; rebuild; }
edit(){ python3 -c "import sys;f,a,b=sys.argv[1:4];s=open(f).read();assert s.count(a)==1,('not unique: '+a[:40]);open(f,'w').write(s.replace(a,b))" "$@"; }
check(){ # want=catch|clean  label  file  find  replace
  local want=$1 label=$2; edit "$3" "$4" "$5" || { echo "SKIP  $label (anchor not found)"; return; }
  rebuild; local f=$(run); restore; total=$((total+1))
  if [ "$want" = catch ]; then [ "$f" -gt 0 ] && { echo "CATCH  $label ($f failed)"; pass=$((pass+1)); } || echo "MISS   $label"
  else [ "$f" -eq 0 ] && { echo "CLEAN  $label"; pass=$((pass+1)); } || echo "FALSE  $label ($f failed)"; fi
}

echo "== Edit the check() lines below for your app, then run. Examples for Aurex: =="
# check catch "invested value calc" "$APP/Frontend/.../holdings.component.ts" "quantity * avgPrice" "quantity + avgPrice"
# check clean "restyle button"      "$APP/Frontend/.../portfolio-list.component.html" "bg-blue-600" "bg-emerald-500"
echo "== $pass/$total expectations met =="
