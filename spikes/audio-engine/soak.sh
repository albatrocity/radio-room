#!/usr/bin/env bash
# soak.sh <dir with EngineSpike.app> <seconds>: both clock methods, on a real mic and on a device with its own clock.
S="$1"; N="$2"; APP="$S/EngineSpike.app"; E="$APP/Contents/Resources/engine"; H="External Headphones"; V="Pro Tools Audio Bridge 2-A"
"$E" --tone 440 --amp 0.003 --out "$H" --seconds $((N + 30)) & T=$!
"$E" --tone 1000 --amp 0.1 --out "$V" --seconds $((N + 30)) & T2=$!
sleep 2
for m in aggregate separate; do
  open -n -W "$APP" --args --log "$S/soak-mic-$m.jsonl" --mode $m --seconds $N --every 10 --out "$H" --mic "External Microphone" --tap-root $T &
  open -n -W "$APP" --args --log "$S/soak-2clock-$m.jsonl" --mode $m --seconds $N --every 10 --out "$H" --mic "$V" --mic-hz 1000 --tap-root $T &
  J="$J $!"
done
wait $J; sleep 3; kill $T $T2 2>/dev/null; echo soak finished
