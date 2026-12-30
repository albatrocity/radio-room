// CloudFront Function (viewer request): send the root domain to www.
function handler(event) {
  var request = event.request
  var host = request.headers.host ? request.headers.host.value.toLowerCase() : ""
  if (host !== "__APEX__") return request

  return {
    statusCode: 301,
    statusDescription: "Moved Permanently",
    headers: {
      location: { value: "https://__CANONICAL__" + request.uri + queryString(request.querystring) },
      "cache-control": { value: "public, max-age=3600" },
    },
  }
}

// CloudFront hands over names and values still percent-encoded, so they are joined as they are.
function queryString(query) {
  var parts = []
  Object.keys(query).forEach(function (name) {
    var entries = query[name].multiValue || [query[name]]
    entries.forEach(function (entry) {
      parts.push(entry.value === "" ? name : name + "=" + entry.value)
    })
  })
  return parts.length ? "?" + parts.join("&") : ""
}
