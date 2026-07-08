#!/bin/bash
# Self-verifying Orca session retake runner (see record-orca-session.mjs for
# the session itself; docs/landing-page-deploy.md + the project memory for the
# full speech-stack ghost story). Gates, all learned the hard way:
#   • module health: `spd-say -O` must list espeak-ng (the dummy fallback
#     SPEAKS its own error message into takes)
#   • kill by FULL cmdline (`pgrep -f "speech-dispatche[r]"`): pkill -x never
#     matches — the kernel truncates comm names to 15 chars, and a stale
#     daemon's orphaned modules speak ghosts into recordings
#   • announcement-window energy check (a wedged speechd logs speech without
#     producing audio)
#   • dirty-take gate: the session script self-rejects if Orca DISPATCHES
#     anything during the narration window
# One-time setup per boot: pulseaudio null sink "capture" (+set-default),
# Xvfb :95, `dbus-launch` env saved to /tmp/landing-demo/orca-env.txt.
# Music for the demos: Drive file 'descent-cinco…' → /tmp/landing-demo/music.mp3.
set -u
FF=$(ls -d ~/tools/ffmpeg-*-static/ffmpeg)
DBUS=$(grep DBUS_SESSION_BUS_ADDRESS /tmp/landing-demo/orca-env.txt | cut -d= -f2-)
export DISPLAY=:95 DBUS_SESSION_BUS_ADDRESS="$DBUS" BASE_URL="${BASE_URL:-http://localhost:3210}"

# Orca defaults to SayAll-on-load: when a web document finishes loading it
# starts READING THE WHOLE PAGE, and keeps walking it in the background —
# straight over the app's narration ("banner… AtriumCollection… User menu…").
# This was the residual overlap voice; it never appears as SPEECH OUTPUT, so
# the old dispatch gate was blind to it. Kill the preference before every run.
python3 - <<'EOF'
import json
p = "/home/claude/.local/share/orca/user-settings.conf"
d = json.load(open(p))
d.setdefault("general", {})["sayAllOnLoad"] = False
json.dump(d, open(p, "w"), indent=4)
EOF

for attempt in 1 2 3 4 5; do
  echo "--- attempt $attempt: restarting speech stack"
  OP=$(pgrep -x orca | head -1); [ -n "$OP" ] && kill "$OP"; sleep 1
  pkill -x speech-dispatcher 2>/dev/null
  # speech-dispatcher does NOT kill its module children — orphaned sd_espeak
  # processes kept SPEAKING stale queue content into every take (the ghost
  # "user menu…" voice that never appeared in orca's dispatch log).
  for pid in $(pgrep -f "sd_espeak-n[g]"); do kill "$pid" 2>/dev/null; done
  sleep 1
  rm -rf /run/user/$(id -u)/speech-dispatcher ~/.cache/speech-dispatcher 2>/dev/null
  MODS=$(spd-say -O 2>/dev/null | tail -n +2)
  echo "speechd modules: $MODS"
  case "$MODS" in *espeak*) : ;; *) echo "NO ESPEAK MODULE — retrying"; continue ;; esac
  orca --replace --debug-file=/tmp/landing-demo/orca-debug.log >/tmp/landing-demo/orca.log 2>&1 &
  sleep 5
  parec -d capture.monitor --file-format=wav /tmp/landing-demo/orca-take.wav &
  REC=$!
  node scripts/landing-demo/record-orca-session.mjs 2>&1 | tee /tmp/landing-demo/session-run.log | while IFS= read -r line; do
    echo "$line"
    [ "$line" = "SESSION_AUDIO_DONE" ] && kill $REC 2>/dev/null
    [ "$line" = "TAKE_DIRTY" ] && kill $REC 2>/dev/null
  done
  # announcements live before the Listen click (~14-16s in): check 4-14s energy
  VOL=$($FF -ss 4 -t 10 -i /tmp/landing-demo/orca-take.wav -af volumedetect -f null - 2>&1 | grep max_volume | grep -oE '\-?[0-9]+\.[0-9]' | head -1)
  echo "announcement-window max: ${VOL} dB"
  DIRTY=$(grep -c TAKE_DIRTY /tmp/landing-demo/session-run.log 2>/dev/null | head -1)
  OK=$(echo "$VOL > -50" | bc)
  if [ "$OK" = "1" ] && [ "$DIRTY" = "0" ]; then
    echo "TAKE_GOOD"
    cp /tmp/landing-demo/orca-take.wav /tmp/landing-demo/orca-good.wav
    exit 0
  fi
  echo "silent announcements — retrying"
done
echo "TAKE_FAILED"
exit 1
