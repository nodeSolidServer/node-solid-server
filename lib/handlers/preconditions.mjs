import debugModule from '../debug.mjs'
import { ifMatchPasses, ifUnmodifiedSincePasses } from '../etag.mjs'

const debug = debugModule.handlers

/**
 * Evaluates the preconditions of requests that would modify or delete a
 * resource: If-Match (RFC 9110 §13.1.1) and If-Unmodified-Since (§13.1.4).
 * A failing precondition is answered with 412 Precondition Failed, before
 * the handler touches the resource.
 */
export default async function handler (req, res, next) {
  const ifMatch = req.headers['if-match']
  const ifUnmodifiedSince = req.headers['if-unmodified-since']
  if (ifMatch === undefined && ifUnmodifiedSince === undefined) return next()

  const ldp = req.app.locals.ldp
  const validator = await ldp.validatorFor(req).catch(() => null)
  const etag = validator ? validator.etag : null

  if (ifMatch !== undefined) {
    // RFC 9110 §13.1.4: If-Unmodified-Since is ignored when If-Match is present
    if (!ifMatchPasses(ifMatch, etag)) {
      debug(`PRECONDITIONS -- If-Match ${ifMatch} does not match ${etag} on ${req.originalUrl}`)
      res.sendStatus(412)
      return
    }
  } else if (!ifUnmodifiedSincePasses(ifUnmodifiedSince, validator ? validator.mtime : null)) {
    debug(`PRECONDITIONS -- If-Unmodified-Since ${ifUnmodifiedSince} failed on ${req.originalUrl}`)
    res.sendStatus(412)
    return
  }

  return next()
}
