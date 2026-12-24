const https = require("https")
const http = require("http")

const MAX_RESPONSE_CHARS = 33554432

function createHttpAdapter({ tlsOptions = () => ({}) } = {}) {
  return {
    request({ url, method = "GET", headers = {}, body = null, timeout = 5000 }) {
      return new Promise((resolve, reject) => {
        const parsed = new URL(url)
        const isHttps = parsed.protocol === "https:"
        const options = {
          hostname: parsed.hostname,
          port: parsed.port,
          path: parsed.pathname + parsed.search,
          method,
          agent: false,
          headers: { ...headers }
        }
        if (isHttps) Object.assign(options, tlsOptions())
        if (body) options.headers["Content-Length"] = Buffer.byteLength(body, "utf8")

        const req = (isHttps ? https : http).request(options, res => {
          let data = ""
          res.setEncoding("utf8")
          res.on("data", chunk => {
            data += chunk
            if (data.length > MAX_RESPONSE_CHARS) req.destroy(new Error("Response too large"))
          })
          res.on("error", reject)
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }))
        })

        const timer = setTimeout(() => {
          const err = new Error("Request timeout")
          err.code = "TIMEOUT"
          req.destroy()
          reject(err)
        }, timeout)

        req.on("error", reject)
        req.on("close", () => clearTimeout(timer))

        if (body) req.write(body)
        req.end()
      })
    }
  }
}

module.exports = { createHttpAdapter }
