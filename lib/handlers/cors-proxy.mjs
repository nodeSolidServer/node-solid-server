import { createProxyMiddleware } from 'http-proxy-middleware'
import cors from 'cors'
import debug from '../debug.mjs'
import dns from 'dns'
import { isIP } from 'net'
import validUrl from 'valid-url'
import { isReservedAddress } from '../utils.mjs'

const CORS_SETTINGS = {
  methods: 'GET',
  exposedHeaders: 'Authorization, User, Location, Link, Vary, Last-Modified, Content-Length, Content-Location, MS-Author-Via, X-Powered-By',
  maxAge: 1728000,
  origin: true
}

// The address that was checked for a host name. The proxy connects to it
// instead of looking the name up again, so that a second DNS answer
// cannot lead the proxy to an address that was never checked.
const checkedAddresses = new Map()
const MAX_CHECKED_ADDRESSES = 1000

function lookupCheckedAddress (hostname, options, callback) {
  const checked = checkedAddresses.get(hostname)
  if (!checked) {
    callback(new Error(`No checked address for ${hostname}`))
    return
  }
  if (options && options.all) {
    callback(null, [{ address: checked.address, family: checked.family }])
  } else {
    callback(null, checked.address, checked.family)
  }
}

const PROXY_SETTINGS = {
  target: 'dynamic',
  logLevel: 'silent',
  changeOrigin: true,
  // A redirect is handed to the client: following it here would fetch a
  // URL that was never checked
  followRedirects: false,
  proxyTimeout: 10000,
  router: req => req.destination.target,
  pathRewrite: (path, req) => req.destination.path,
  // http-proxy fills this object in with the options of the outgoing
  // request, so this is the lookup the connection uses
  ssl: { lookup: lookupCheckedAddress }
}

// Adds a CORS proxy handler to the application on the given path
export default function addCorsProxyHandler (app, path) {
  const corsHandler = cors(CORS_SETTINGS)
  const proxyHandler = createProxyMiddleware(PROXY_SETTINGS)

  debug.settings(`CORS proxy listening at ${path}?uri={uri}`)
  app.get(path, extractProxyConfig, corsHandler, proxyHandler)
}

// Returns the parts of an absolute http(s) URL, or null for anything else
function parseUri (uri) {
  let parsed
  try {
    parsed = new URL(uri)
  } catch (error) {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null
  }
  return {
    protocol: parsed.protocol,
    host: parsed.host,
    // an IPv6 address is written between square brackets in a URL
    hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
    path: `${parsed.pathname}${parsed.search}`
  }
}

function badRequest (res, message) {
  res.status(400).type('text/plain').send(message)
}

// Extracts proxy configuration parameters from the request
function extractProxyConfig (req, res, next) {
  // Retrieve and validate the destination URL
  const uri = typeof req.query.uri === 'string' ? req.query.uri : undefined
  debug.settings(`Proxy request for ${uri}`)
  const destination = validUrl.isUri(uri) ? parseUri(uri) : null
  if (!destination) {
    return badRequest(res, `Invalid URL passed: ${uri || '(none)'}`)
  }

  // Parse the URL and retrieve its host's IP address
  const { protocol, host, hostname, path } = destination
  // Verifies and adds the proxy configuration to the request
  const addProxyConfig = (error, hostAddress, family) => {
    // Ensure the host is not a local IP
    if (error || isReservedAddress(hostAddress)) {
      return badRequest(res, `Cannot proxy ${uri}`)
    }
    checkedAddresses.set(hostname, { address: hostAddress, family })
    if (checkedAddresses.size > MAX_CHECKED_ADDRESSES) {
      checkedAddresses.delete(checkedAddresses.keys().next().value)
    }
    req.destination = { path, target: `${protocol}//${host}` }
    next()
  }
  const family = isIP(hostname)
  if (family) {
    addProxyConfig(null, hostname, family)
  } else {
    dns.lookup(hostname, (error, hostAddress, addressFamily) => addProxyConfig(error, hostAddress, addressFamily))
  }
}
