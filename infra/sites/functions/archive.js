// CloudFront Function (viewer request): clean URLs for the prerendered archive.
// SvelteKit writes /events/<slug> as /events/<slug>.html.
var REDIRECTS = {
  "/events/2026-06-19-june-bugs-2026": "/events/2026-06-18-june-bugs-2026",
}

function handler(event) {
  var request = event.request
  var uri = request.uri

  if (uri === "/") {
    request.uri = "/index.html"
    return request
  }

  // One leading slash only: "//host/" must never become a protocol-relative redirect.
  var path = "/" + uri.replace(/^\/+/, "").replace(/\/+$/, "")
  var target = REDIRECTS[path] || path
  if (target !== uri) {
    return {
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: { location: { value: target } },
    }
  }

  if (uri.substring(uri.lastIndexOf("/") + 1).indexOf(".") === -1) {
    request.uri = uri + ".html"
  }
  return request
}
