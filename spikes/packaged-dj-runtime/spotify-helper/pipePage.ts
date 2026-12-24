import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
/** The part of a puppeteer Page that SpotifyDeviceHost uses, over the helper's pipe. */
export function openHelper(exe: string) {
  const child = spawn(exe, [], { stdio: ["pipe", "pipe", "inherit"] })
  const waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
  const exposed = new Map<string, (...a: any[]) => any>()
  let n = 0, closed = false; const info = { sound: 0, calls: 0, worst: 0 }
  const send = (o: object) => child.stdin.write(JSON.stringify(o) + "\n")
  const ask = (o: object) => new Promise<any>((ok, no) => { const id = ++n, t = performance.now(); info.calls++
    waiting.set(id, { ok: (v) => { info.worst = Math.max(info.worst, performance.now() - t); ok(v) }, no }); send({ id, ...o }) })
  child.on("exit", () => { closed = true; for (const w of waiting.values()) w.no(new Error("helper ended")) })
  createInterface({ input: child.stdout }).on("line", async (l) => { const d = JSON.parse(l)
    if (d.event === "sound") info.sound = d.pid
    else if (d.event === "call") { try { const v = await exposed.get(d.name)!(...JSON.parse(d.args)); send({ op: "answer", call: d.call, value: JSON.stringify(v ?? null) }) } catch (e) { send({ op: "answer", call: d.call, error: String(e) }) } }
    else if (d.id) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w?.no(new Error(d.error)) : w?.ok(d.value) } })
  const page: any = {
    goto: (url: string) => ask({ op: "goto", url }),
    evaluate: async (fn: Function | string, ...args: any[]) => JSON.parse((await ask({ op: "eval", fn: String(fn), args: JSON.stringify(args) })) ?? "null"),
    exposeFunction: (name: string, fn: any) => { exposed.set(name, fn); return ask({ op: "expose", name }) },
    click: async () => {}, bringToFront: async () => {}, mouse: { click: async () => {} }, isClosed: () => closed,
    createCDPSession: async () => ({ on() {}, off() {}, send: async () => ({}), detach: async () => {} }),
  }
  return { page, info, child, end: () => child.stdin.end() }
}
