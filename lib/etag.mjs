/**
 * Entity-tag helpers (RFC 9110 §8.8.3 and §13.1).
 *
 * NSS ETags are *strong* and version the state of the resource, not a
 * particular representation of it: they are derived from the file stats
 * that are already read for Last-Modified, or, for containers, from the
 * container listing itself. This keeps them cheap enough to compute on
 * every request (no content hashing, no re-reading of streams).
 *
 * Known limitations of the ETag / conditional request support:
 *
 * - One ETag per resource, not per representation: text/turtle and
 *   application/ld+json of the same resource share the same ETag
 *   (Vary: Accept is set globally, so caches are not confused).
 * - File ETags come from the stats (inode, size, mtime), not from the
 *   content: on a file system with a coarse mtime resolution, an in-place
 *   edit that keeps the size could keep the ETag.
 * - Container ETags are the hash of the serialized listing: HEAD on a
 *   container builds the listing, and the value changes when the
 *   serializer output changes even when the data did not.
 * - If-Range is not evaluated: a range request is answered with 206 even
 *   when the client's validator no longer matches (RFC 9110 §13.1.5
 *   expects the full 200 in that case).
 * - Preconditions are evaluated on PUT, PATCH and DELETE only, not on
 *   COPY or POST, and not for a tag-valued If-None-Match on writes: the
 *   historical `If-None-Match: *` check in handlers/put.mjs (which exempts
 *   containers) is kept untouched for compatibility.
 * - Preconditions are evaluated by handlers/preconditions.mjs before the
 *   handler takes its write lock, so two concurrent writes carrying the
 *   same valid ETag can both pass.
 * - In If-Match, weak entity-tags never match (as required), so a client
 *   holding a weak validator gets 412 instead of a silent overwrite.
 * - Conditional GET is skipped when the client negotiates PREP
 *   notifications (Accept-Events header).
 */
import crypto from 'crypto'

const WEAK_PREFIX = /^W\//

/**
 * Strong ETag of a file, derived from the stats that Last-Modified uses.
 * Any change to the file (write, replace, touch) changes the inode, the
 * size or the modification time.
 *
 * @param stats {fs.Stats}
 * @returns {string} quoted entity-tag, e.g. `"k3f9-1a-2n1xq4"`
 */
export function etagFromStats (stats) {
  const mtime = stats.mtimeMs !== undefined ? stats.mtimeMs : stats.mtime.getTime()
  const ino = stats.ino !== undefined ? stats.ino : 0
  return `"${ino.toString(36)}-${stats.size.toString(36)}-${Math.round(mtime).toString(36)}"`
}

/**
 * Strong ETag of a serialized representation. Used for containers, whose
 * state is the listing: the listing changes when a member is added,
 * removed or modified, which the directory stats do not reliably show.
 *
 * @param content {string}
 * @returns {string} quoted entity-tag
 */
export function etagFromContent (content) {
  return `"${crypto.createHash('sha1').update(content).digest('hex')}"`
}

/**
 * Splits an If-Match / If-None-Match header value into its entity-tags.
 *
 * @param header {string|undefined}
 * @returns {string[]}
 */
export function parseEtagList (header) {
  if (!header) return []
  return header.split(',').map(tag => tag.trim()).filter(tag => tag.length > 0)
}

/**
 * Weak comparison (RFC 9110 §8.8.3.2), used by If-None-Match.
 */
export function etagWeakMatch (a, b) {
  return a.replace(WEAK_PREFIX, '') === b.replace(WEAK_PREFIX, '')
}

/**
 * Strong comparison (RFC 9110 §8.8.3.2), used by If-Match: weak validators
 * never match.
 */
export function etagStrongMatch (a, b) {
  if (WEAK_PREFIX.test(a) || WEAK_PREFIX.test(b)) return false
  return a === b
}

/**
 * Evaluates an If-Match precondition (RFC 9110 §13.1.1).
 * `*` matches any current representation, i.e. the resource must exist.
 *
 * @param header {string} the If-Match header value
 * @param currentEtag {string|null} the ETag of the current resource state
 * @returns {boolean} true if the precondition is satisfied
 */
export function ifMatchPasses (header, currentEtag) {
  const tags = parseEtagList(header)
  if (tags.length === 0) return true // malformed: ignore the header
  if (currentEtag === null || currentEtag === undefined) return false
  return tags.some(tag => tag === '*' || etagStrongMatch(tag, currentEtag))
}

/**
 * Evaluates an If-None-Match precondition (RFC 9110 §13.1.3): true when
 * one of the tags matches the current state (weak comparison).
 *
 * @param header {string} the If-None-Match header value
 * @param currentEtag {string|null} the ETag of the current resource state
 * @returns {boolean} true if the precondition matched
 */
export function ifNoneMatchMatches (header, currentEtag) {
  const tags = parseEtagList(header)
  if (tags.length === 0) return false
  if (currentEtag === null || currentEtag === undefined) return false
  return tags.some(tag => tag === '*' || etagWeakMatch(tag, currentEtag))
}

/**
 * Evaluates an If-Unmodified-Since precondition (RFC 9110 §13.1.4).
 * HTTP dates have a one second resolution.
 *
 * @param header {string} the If-Unmodified-Since header value
 * @param mtime {Date|undefined} the modification time of the resource
 * @returns {boolean} true if the precondition is satisfied
 */
export function ifUnmodifiedSincePasses (header, mtime) {
  const since = Date.parse(header)
  if (Number.isNaN(since)) return true // invalid date: ignore the header
  if (!mtime) return true
  return Math.floor(mtime.getTime() / 1000) <= Math.floor(since / 1000)
}
