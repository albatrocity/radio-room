#!/usr/bin/env bash
# fixtures.sh <dir>: test clips. Needs a full ffmpeg (Homebrew). A sweep from the first sample shows any lost start.
set -euo pipefail; D="$1"; mkdir -p "$D"; cd "$D"
ff() { ffmpeg -y -loglevel error "$@"; }
ff -f lavfi -i "aevalsrc='0.2*sin(2*PI*(300*t+50*t*t))':s=48000:d=6" -ac 1 -c:a pcm_s16le sweep.wav
ff -i sweep.wav -c:a libmp3lame -b:a 192k theme.mp3
ff -i sweep.wav -c:a aac -b:a 64k voicemail.m4a                       # Safari
ff -i sweep.wav -c:a libopus -b:a 32k -live 1 -f webm voicemail.webm  # Chrome's recorder: no length stored
ff -i sweep.wav -c:a libvorbis theme.ogg 2>/dev/null || ff -i sweep.wav -c:a libopus theme.ogg
ff -i sweep.wav -t 1 short.wav
head -c 4000 /dev/urandom > broken.mp3
/usr/bin/say -v Samantha -o speech.aiff -- "Listening Room test"
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj /CN=127.0.0.1 2>/dev/null
ls -la | awk '{print $5, $9}'
