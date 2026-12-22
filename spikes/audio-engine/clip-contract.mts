// Spike S5: the same checks against Bridge's real UrlPlayback (mpv) and the engine's clip players.
//   tsx clip-contract.mts mpv|engine <fixtures-dir> <mpv> <silent device name> <silent device uid> [clips binary]
import { spawn } from "node:child_process"
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs"
import { createServer } from "node:https"
import { createInterface } from "node:readline"
import { UrlPlayback } from "../../apps/bridge-daemon/src/drivers/urlPlayback"

const [which, dir, mpv, devName, devUid, bin] = process.argv.slice(2) as string[]
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
type State = { state: string; progressMs: number | null; durationMs: number | null; observed?: boolean }
type Player = { play(url: string, mode?: "enqueue"): Promise<unknown>; pause(): Promise<unknown>; resume(): Promise<unknown>; stop(): Promise<unknown>; seek(ms: number): Promise<unknown>; state(): Promise<State> }

const server = createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, async (req, res) => {
  const u = new URL(req.url!, "https://x"); const f = `${dir}${u.pathname}`
  await sleep(Number(u.searchParams.get("delay") ?? 0))
  if (!existsSync(f)) return res.writeHead(404).end()
  const size = statSync(f).size; const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "")
  const start = m ? Number(m[1]) : 0; const end = m?.[2] ? Number(m[2]) : size - 1
  res.writeHead(m ? 206 : 200, { "accept-ranges": "bytes", "content-length": end - start + 1, ...(m && { "content-range": `bytes ${start}-${end}/${size}` }) })
  createReadStream(f, { start, end }).pipe(res)
})
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
const url = (p: string) => `https://127.0.0.1:${(server.address() as { port: number }).port}/${p}`

let call: (c: Record<string, unknown>) => Promise<any> = async () => ({})
let p: Player
if (which === "mpv") {
  const u = new UrlPlayback({ label: "url-ducked", getMpvPath: () => mpv, getAudioDevice: () => `coreaudio/${devUid}` })
  p = { play: (x, mode) => u.play({ url: x, mode }), pause: () => u.pause(), resume: () => u.resume(), stop: () => u.stop(), seek: (ms) => u.seekTo(ms), state: () => u.getState() as Promise<State> }
} else {
  const c = spawn(bin!, ["--out", devName, "--decoder", mpv], { stdio: ["pipe", "pipe", "inherit"] })
  const waiting = new Map<number, (v: any) => void>(); let n = 0
  createInterface({ input: c.stdout }).on("line", (l) => { const d = JSON.parse(l); waiting.get(d.id)?.(d) })
  call = (cmd) => new Promise((r) => { const id = ++n; waiting.set(id, r); c.stdin.write(JSON.stringify({ ...cmd, id }) + "\n") })
  p = { play: (x, mode) => call({ cmd: "play", source: x, mode }), pause: () => call({ cmd: "pause" }), resume: () => call({ cmd: "resume" }), stop: () => call({ cmd: "stop" }), seek: (ms) => call({ cmd: "seek", ms }), state: async () => (await call({ cmd: "state" })).state }
}
const fmt = (s: State) => `${s.state} ${s.progressMs ?? "-"}/${s.durationMs ?? "-"}${s.observed === false ? " unobserved" : ""}`
const say = (k: string, v: unknown) => console.log(`${which.padEnd(6)} | ${k.padEnd(28)} | ${v}`)
async function until(ok: (s: State) => boolean, ms: number) { const t = Date.now(); let s = await p.state(); while (!ok(s) && Date.now() - t < ms) { await sleep(20); s = await p.state() } return { ms: Date.now() - t, s, ok: ok(s) } }
/** The wait in playSegmentThemeAudio.ts: how long the room's music stays paused. */
async function themeHold() {
  const t = Date.now(); await sleep(400); const first = await p.state()
  const deadline = Date.now() + Math.min(300_000, (first.durationMs || 300_000) + 2000); const startBy = Date.now() + 2000; let saw = false
  while (Date.now() < Math.min(deadline, t + 12_000)) {
    const s = await p.state(); if (s.observed === false) break
    if (s.state === "playing") { saw = true; if (s.durationMs && s.progressMs != null && s.progressMs >= s.durationMs - 250) break } else if (saw || Date.now() >= startBy) break
    await sleep(500)
  }
  return Date.now() - t
}

say("before first use", fmt(await p.state()))
await p.play(url("theme.mp3")); say("sound starts after (cold)", (await until((s) => (s.progressMs ?? 0) > 0, 4000)).ms + " ms")
await sleep(600); await p.pause(); const a = await p.state(); await sleep(400); const b = await p.state()
say("pause holds", `${fmt(a)} then ${fmt(b)}`)
await p.resume(); await p.seek(4000); await sleep(200); say("seek to 4000, +200 ms", fmt(await p.state()))
const end = await until((s) => s.state !== "playing", 5000); say("at the end", `${fmt(end.s)} after ${end.ms} ms`)
await p.resume(); await sleep(500); say("play again from the end", fmt(await p.state()))
await p.seek(5500); await until((s) => s.state !== "playing", 3000); await p.seek(2000); await sleep(200); const back = await p.state(); await p.resume(); await sleep(300); say("scrub back from the end", `${fmt(back)}; after play ${fmt(await p.state())}`)
await p.play(url("theme.mp3")); say("theme hold for a 6 s clip", (await themeHold()) + " ms")
for (const f of ["voicemail.webm", "voicemail.m4a", "theme.ogg"]) { await p.play(url(f)); const g = await until((s) => (s.progressMs ?? 0) > 0, 4000); await sleep(400); say(f, `starts ${g.ok ? g.ms + " ms" : "never"}; ${fmt(await p.state())}`) }
await p.play(url("short.wav")); await p.play(url("theme.mp3"), "enqueue"); await sleep(2500); say("1 s clip, then queued clip", fmt(await p.state()))
await p.play(url("missing.mp3")); await p.play(url("theme.mp3"), "enqueue"); await sleep(1500); say("404, then queued clip", fmt(await p.state()))
await p.play(url("short.wav")); await sleep(1600); await p.play(url("theme.mp3"), "enqueue"); await sleep(600); say("queued after the end", fmt(await p.state()))
await p.play(url("theme.mp3")); await sleep(300); await p.play(url("theme.ogg")); await sleep(500); say("replace mid-clip", fmt(await p.state()))
await p.play(url("missing.mp3")); await sleep(1500); say("404", fmt(await p.state()))
await p.play(url("broken.mp3")); await sleep(1500); say("not audio", fmt(await p.state()))
await p.play(url("theme.mp3?delay=1500")); await sleep(400); const slow = await p.state(); const st = await until((s) => (s.progressMs ?? 0) > 0, 6000); say("slow server, at 400 ms", `${fmt(slow)}; sound at ${st.ms + 400} ms`)
await p.play(url("missing.mp3")); say("theme hold when it is a 404", (await themeHold()) + " ms (test stops at 12000)")
await p.play(url("theme.mp3")); await sleep(300); await p.stop(); say("stop", fmt(await p.state()))

if (which === "engine") {
  const decode = (f: string) => new Promise<Float32Array>((r) => { const c = spawn(mpv, ["--no-config", "--no-video", "--no-terminal", "--ao=pcm", "--ao-pcm-waveheader=no", "--ao-pcm-file=/dev/stdout", "--audio-format=float", "--audio-samplerate=48000", "--audio-channels=stereo", "--", f]); const o: Buffer[] = []; c.stdout.on("data", (x) => o.push(x)); c.on("close", () => { const b = Buffer.concat(o); r(new Float32Array(new Uint8Array(b).buffer)) }) })
  await sleep(300)
  for (const f of ["short.wav", "speech.aiff", "speech.aiff"]) {
    const want = await decode(`${dir}/${f}`); const at = (await call({ cmd: "mark" })).at
    const t = Date.now(); await call({ cmd: "play", player: "speech", source: `${dir}/${f}`, mode: "enqueue" })
    await sleep((want.length / 96) + 700)
    const raw = Buffer.from((await call({ cmd: "mix", at, n: 48000 * 4 })).pcm, "base64"); const got = new Float32Array(new Uint8Array(raw).buffer)
    const g0 = got.findIndex((x) => x !== 0), w0 = want.findIndex((x) => x !== 0); let bad = 0
    for (let i = 0; i < want.length - w0; i++) if (got[g0 + i] !== want[w0 + i]) bad++
    say(`every sample: ${f}`, `${bad} of ${want.length} differ; sound ${Math.round((g0 - w0) / 96)} ms after the request`)
  }
}
await p.stop(); process.exit(0)
