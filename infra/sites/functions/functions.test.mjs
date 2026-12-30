// Run with: node --test infra/sites/functions/functions.test.mjs
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

function load(name, replacements = {}) {
  let code = readFileSync(new URL(name, import.meta.url), "utf8")
  for (const [from, to] of Object.entries(replacements)) code = code.replaceAll(from, to)
  return new Function(`${code}; return handler`)()
}

const request = (uri, { host = "x", querystring = {} } = {}) => ({
  request: { uri, querystring, headers: { host: { value: host } } },
})

const web = load("web.js", { __APEX__: "example.club", __CANONICAL__: "www.example.club" })
const archive = load("archive.js")

test("web: apex redirects to www with path and query", () => {
  const res = web(
    request("/rooms/a%20b", {
      host: "example.club",
      querystring: {
        flag: { value: "" },
        q: { value: "a%26b" },
        t: { value: "1", multiValue: [{ value: "1" }, { value: "2" }] },
      },
    }),
  )
  assert.equal(res.statusCode, 301)
  assert.equal(
    res.headers.location.value,
    "https://www.example.club/rooms/a%20b?flag&q=a%26b&t=1&t=2",
  )
})

test("web: www passes through untouched", () => {
  assert.equal(web(request("/rooms/a", { host: "www.example.club" })).uri, "/rooms/a")
})

test("archive: rewrites clean URLs and leaves files alone", () => {
  assert.equal(archive(request("/")).uri, "/index.html")
  assert.equal(archive(request("/events/2026-01-01-x")).uri, "/events/2026-01-01-x.html")
  assert.equal(archive(request("/_app/version.json")).uri, "/_app/version.json")
  assert.equal(archive(request("/__data.json")).uri, "/__data.json")
})

test("archive: redirects trailing slashes and the old June URL", () => {
  const to = (uri) => archive(request(uri)).headers.location.value
  assert.equal(to("/events/x/"), "/events/x")
  assert.equal(to("/events/2026-06-19-june-bugs-2026"), "/events/2026-06-18-june-bugs-2026")
  assert.equal(to("/events/2026-06-19-june-bugs-2026/"), "/events/2026-06-18-june-bugs-2026")
  assert.equal(to("//evil.example/"), "/evil.example")
})
