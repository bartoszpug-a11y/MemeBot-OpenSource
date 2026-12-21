#!/bin/sh
# End-to-end test of the state backup single-writer lease (simulates a Render zero-downtime redeploy).
# Run from server/: sh scripts/test-handoff.sh
set -u
cd "$(dirname "$0")/.."
T=$(mktemp -d)
FG=19999
export STATE_GITHUB_API=http://127.0.0.1:$FG STATE_GITHUB_TOKEN=test STATE_GITHUB_REPO=o/r \
  STATE_LEASE_CHECK_SEC=2 STATE_HANDOFF_WAIT_SEC=20 DISABLE_NETWORK=1 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
fail=0
check() { if eval "$2"; then echo "OK   $1"; else echo "FAIL $1"; fail=1; fi; }
wait_up() { i=0; until curl -fs "localhost:$1/api/health" >/dev/null 2>&1 || [ $i -ge 120 ]; do sleep 1; i=$((i+1)); done; }
tests() { curl -s "localhost:$1/api/tests"; }
start() { DATA_DIR=$T/$1 PORT=$2 node --import tsx src/index.ts >"$T/$1.log" 2>&1 & echo $!; }

node scripts/fake-github.mjs $FG >"$T/gh.log" 2>&1 & GH=$!
sleep 1

# 1) first container A: fresh, paused by default, start a new test, then resume
A=$(start A 18101); wait_up 18101
check "A starts paused" "tests 18101 | grep -q '\"running\":false'"
curl -s -XPOST localhost:18101/api/tests/new -H 'content-type: application/json' -d '{"capital":200,"confirm":true}' >/dev/null
curl -s -XPOST localhost:18101/api/bot/start >/dev/null; curl -s -XPOST localhost:18101/api/bot/resume >/dev/null
sleep 5
SID=$(tests 18101 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).current.id))')
check "A running after manual start" "tests 18101 | grep -q '\"running\":true'"

# 2) redeploy: B starts while A still runs -> A must hand off, B must restore A's state
B=$(start B 18102); wait_up 18102
check "B restored the same session ($SID)" "tests 18102 | grep -q \"$SID\""
check "B kept A's running state" "tests 18102 | grep -q '\"running\":true'"
check "A handed off" "grep -q 'handing off' $T/A.log"
check "B saw the handoff" "grep -q 'handed off its final state' $T/B.log"

# 3) old container A shuts down: it must NOT write the snapshot any more
before=$(grep -c 'WRITE state.json.gz' "$T/gh.log")
kill -TERM "$A"; sleep 4
after=$(grep -c 'WRITE state.json.gz' "$T/gh.log")
check "A wrote nothing after handoff ($before -> $after)" "[ $before -eq $after ]"

# 4) a stale/legacy writer overwrites the snapshot -> owner B re-asserts its state
node -e '
const z=require("zlib");const b=z.gzipSync(Buffer.from(JSON.stringify({v:1,savedAt:1,tables:{kv:[{key:"portfolio:balanced",value:"{\"cash\":20.46}"}]}})));
(async()=>{const g=await (await fetch(process.env.STATE_GITHUB_API+"/repos/o/r/contents/state.json.gz?ref=bot-state")).json();
await fetch(process.env.STATE_GITHUB_API+"/repos/o/r/contents/state.json.gz",{method:"PUT",body:JSON.stringify({message:"legacy stale write",content:b.toString("base64"),sha:g.sha})});})()'
sleep 6
check "B re-asserted after a stale write" "tail -1 $T/gh.log | grep -q 'WRITE state.json.gz bot state'"

# 5) B pauses, shuts down cleanly (lease released) -> C starts without waiting, restores paused state
curl -s -XPOST localhost:18102/api/bot/pause >/dev/null; sleep 5
kill -TERM "$B"; sleep 5
t0=$(date +%s); C=$(start C 18103); wait_up 18103; t1=$(date +%s)
check "C did not wait for a handoff ($((t1-t0)) s)" "[ $((t1-t0)) -lt 15 ]"
check "C restored the same session" "tests 18103 | grep -q \"$SID\""
check "C is paused (pause survives restart)" "tests 18103 | grep -q '\"running\":false'"
check "C has \$200 and 0 trades" "curl -s localhost:18103/api/portfolio | grep -q '\"cash\":200' && [ \"\$(curl -s 'localhost:18103/api/trades')\" = '[]' ]"
kill -TERM "$C"; sleep 3
kill "$GH" 2>/dev/null
[ $fail -eq 0 ] && echo "ALL OK" || { echo "logs in $T"; exit 1; }
