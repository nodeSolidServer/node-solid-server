import fs from 'fs'
import path from 'path'
import util from 'util'
import $rdf from 'rdflib'
import from from 'from2'
import url, { fileURLToPath } from 'url'
import debugModule from './debug.mjs'
import getSize from 'get-folder-size'
import vocab from 'solid-namespace'
import ipRange from 'ip-range-check'

const nsObj = vocab($rdf)
const debug = debugModule.fs
/**
 * Returns a fully qualified URL from an Express.js Request object.
 * (It's insane that Express does not provide this natively.)
 *
 * Usage:
 *
 *   ```
 *   console.log(util.fullUrlForReq(req))
 *   // -> https://example.com/path/to/resource?q1=v1
 *   ```
 *
 * @method fullUrlForReq
 *
 * @param req {IncomingRequest} Express.js request object
 *
 * @return {string} Fully qualified URL of the request
 */
export function fullUrlForReq (req) {
  const fullUrl = url.format({
    protocol: req.protocol,
    host: req.get('host'),
    pathname: url.resolve(req.baseUrl, req.path),
    query: req.query
  })

  return fullUrl
}

/**
 * Removes the `<` and `>` brackets around a string and returns it.
 * Used by the `allow` handler in `verifyDelegator()` logic.
 * @method debrack
 *
 * @param s {string}
 *
 * @return {string}
 */
export function debrack (s) {
  if (!s || s.length < 2) {
    return s
  }
  if (s[0] !== '<') {
    return s
  }
  if (s[s.length - 1] !== '>') {
    return s
  }
  return s.substring(1, s.length - 1)
}

/**
 * Parse RDF content based on content type.
 *
 * @method parse
 * @param graph {Graph} rdflib Graph object to parse into
 * @param data {string} Data to parse
 * @param base {string} Base URL
 * @param contentType {string} Content type
 * @return {Graph} The parsed graph
 */
export async function parse (data, baseUri, contentType) {
  const graph = $rdf.graph()
  return new Promise((resolve, reject) => {
    try {
      return $rdf.parse(data, graph, baseUri, contentType, (err, str) => {
        if (err) {
          return reject(err)
        }
        resolve(str)
      })
    } catch (err) {
      return reject(err)
    }
  })
}

/**
 * Returns the base filename (without directory) for a given path.
 *
 * @method pathBasename
 *
 * @param fullpath {string}
 *
 * @return {string}
 */
export function pathBasename (fullpath) {
  let bname = ''
  if (fullpath) {
    bname = (fullpath.lastIndexOf('/') === fullpath.length - 1)
      ? ''
      : path.basename(fullpath)
  }
  return bname
}

/**
 * Checks to see whether a string has the given suffix.
 *
 * @method hasSuffix
 *
 * @param str {string}
 * @param suffix {string}
 *
 * @return {boolean}
 */
export function hasSuffix (path, suffixes) {
  for (const i in suffixes) {
    if (path.indexOf(suffixes[i], path.length - suffixes[i].length) !== -1) {
      return true
    }
  }
  return false
}

/**
 * Serializes an `rdflib` graph to a string.
 *
 * @method serialize
 *
 * @param graph {Graph} rdflib Graph object
 * @param base {string} Base URL
 * @param contentType {string}
 *
 * @return {string}
 */
export function serialize (graph, base, contentType) {
  return new Promise((resolve, reject) => {
    try {
      // target, kb, base, contentType, callback
      $rdf.serialize(null, graph, base, contentType, function (err, result) {
        if (err) {
          return reject(err)
        }
        if (result === undefined) {
          return reject(new Error('Error serializing the graph to ' +
            contentType))
        }

        resolve(result)
      })
    } catch (err) {
      reject(err)
    }
  })
}

/**
 * Translates common RDF content types to `rdflib` parser names.
 *
 * @method translate
 *
 * @param contentType {string}
 *
 * @return {string}
 */
export function translate (stream, baseUri, from, to) {
  return new Promise((resolve, reject) => {
    let data = ''
    stream
      .on('data', function (chunk) {
        data += chunk
      })
      .on('end', function () {
        const graph = $rdf.graph()
        $rdf.parse(data, graph, baseUri, from, function (err) {
          if (err) return reject(err)
          resolve(serialize(graph, baseUri, to))
        })
      })
  })
}

/**
 * Converts a given string to a Node.js Readable Stream.
 *
 * @method stringToStream
 *
 * @param string {string}
 *
 * @return {ReadableStream}
 */
export function stringToStream (string) {
  return from(function (size, next) {
    // if there's no more content
    // left in the string, close the stream.
    if (!string || string.length <= 0) {
      return next(null, null)
    }

    // Pull in a new chunk of text,
    // removing it from the string.
    const chunk = string.slice(0, size)
    string = string.slice(size)

    // Emit "chunk" from the stream.
    next(null, chunk)
  })
}

/**
 * Removes line ending characters (\n and \r) from a string.
 *
 * @method stripLineEndings
 * @param str {string}
 * @return {string}
 */
export function stripLineEndings (obj) {
  if (!obj) { return obj }

  return obj.replace(/(\r\n|\n|\r)/gm, '')
}

/**
 * Routes the resolved file. Serves static files with content negotiation.
 *
 * @method routeResolvedFile
 * @param req {IncomingMessage} Express.js request object
 * @param res {ServerResponse} Express.js response object
 * @param file {string} resolved filename
 * @param contentType {string} MIME type of the resolved file
 * @param container {boolean} whether this is a container
 * @param next {Function} Express.js next callback
 */
export function routeResolvedFile (router, path, file, appendFileName = true) {
  const fullPath = appendFileName ? path + file.match(/[^/]+$/) : path
  const fullFile = fileURLToPath(import.meta.resolve(file))
  router.get(fullPath, (req, res) => res.sendFile(fullFile))
}

/**
 * Returns the quota for a user in a root
 * @param root
 * @param serverUri
 * @returns {Promise<Number>} The quota in bytes
 */
export async function getQuota (root, serverUri) {
  const filename = path.join(root, 'settings/serverSide.ttl')
  debug('Reading quota from ' + filename)
  let prefs
  try {
    prefs = await _asyncReadfile(filename)
  } catch (error) {
    debug('Setting no quota. While reading serverSide.ttl, got ' + error)
    return Infinity
  }
  const graph = $rdf.graph()
  const storageUri = serverUri.endsWith('/') ? serverUri : serverUri + '/'
  try {
    $rdf.parse(prefs, graph, storageUri, 'text/turtle')
  } catch (error) {
    throw new Error('Failed to parse serverSide.ttl, got ' + error)
  }
  return Number(graph.anyValue($rdf.sym(storageUri), nsObj.solid('storageQuota'))) || Infinity
}

/**
 * Returns true of the user has already exceeded their quota, i.e. it
 * will check if new requests should be rejected, which means they
 * could PUT a large file and get away with it.
 */
export async function overQuota (root, serverUri) {
  const quota = await getQuota(root, serverUri)
  if (quota === Infinity) {
    return false
  }
  // TODO: cache this value?
  const size = await actualSize(root)
  return (size > quota)
}

/**
 * Returns the number of bytes that is occupied by the actual files in
 * the file system. IMPORTANT NOTE: Since it traverses the directory
 * to find the actual file sizes, this does a costly operation, but
 * neglible for the small quotas we currently allow. If the quotas
 * grow bigger, this will significantly reduce write performance, and
 * so it needs to be rewritten.
 */
function actualSize (root) {
  return util.promisify(getSize)(root)
}

function _asyncReadfile (filename) {
  return util.promisify(fs.readFile)(filename, 'utf-8')
}

/**
 * Get the content type from a headers object
 * @param headers An Express or Fetch API headers object
 * @return {string} A content type string
 */
export function getContentType (headers) {
  const value = headers.get ? headers.get('content-type') : headers['content-type']
  return value ? value.replace(/;.*/, '') : ''
}

/**
 * The largest request body a handler reads into memory: the server's
 * maxRequestBody option (--max-request-body, SOLID_MAX_REQUEST_BODY),
 * a megabyte when it is not set.
 * @param req An Express.js request object
 * @return {string|number} A size body-parser understands ('1mb', '500kb', a number of bytes)
 */
export function maxRequestBody (req) {
  return req.app.locals.ldp.maxRequestBody || '1mb'
}

// https://en.wikipedia.org/wiki/Reserved_IP_addresses
export const RESERVED_IP_RANGES = [
  '127.0.0.0/8', // loopback
  '::1/128', // loopback
  '::/128', // unspecified
  '0.0.0.0/8', // current network (only valid as source address)
  '169.254.0.0/16', // link-local
  '10.0.0.0/8', // private network
  '100.64.0.0/10', // Shared Address Space
  '172.16.0.0/12', // private network
  '192.0.0.0/24', // IETF Protocol Assignments
  '192.0.2.0/24', // TEST-NET-1, documentation and examples
  '192.88.99.0/24', // IPv6 to IPv4 relay (includes 2002::/16)
  '192.168.0.0/16', // private network
  '198.18.0.0/15', // network benchmark tests
  '198.51.100.0/24', // TEST-NET-2, documentation and examples
  '203.0.113.0/24', // TEST-NET-3, documentation and examples
  '224.0.0.0/4', // IP multicast (former Class D network)
  '240.0.0.0/4', // reserved (former Class E network)
  '255.255.255.255', // broadcast
  '64:ff9b::/96', // IPv4/IPv6 translation (RFC 6052)
  '100::/64', // discard prefix (RFC 6666)
  '2001::/32', // Teredo tunneling
  '2001:10::/28', // deprecated (previously ORCHID
  '2001:20::/28', // ORCHIDv2
  '2001:db8::/32', // documentation and example source code
  '2002::/16', // 6to4
  'fc00::/7', // unique local address
  'fe80::/10', // link-local address
  'ff00::/8' // multicast
]

/**
 * Returns true when the given address is a reserved one: loopback,
 * private, link-local, multicast, ..., an address this server must not
 * contact on behalf of a client.
 * @param address {string} An IPv4 or IPv6 address
 * @return {boolean}
 */
export function isReservedAddress (address) {
  return RESERVED_IP_RANGES.some(range => ipRange(address, range))
}

/**
 * Returns true when the given URL is served by the server at serverUri:
 * the server itself, or one of its pods when it hosts accounts as
 * subdomains (https://tim.example.com/ for https://example.com).
 * A URL of another host that merely contains the server's host name is
 * not local.
 * @param candidate {string} The URL to check
 * @param serverUri {string} The URL of the server
 * @return {boolean}
 */
export function isLocalUrl (candidate, serverUri) {
  let target, server
  try {
    target = new url.URL(candidate)
    server = new url.URL(serverUri)
  } catch (error) {
    return false
  }
  return target.port === server.port &&
    (target.hostname === server.hostname || target.hostname.endsWith(`.${server.hostname}`))
}
