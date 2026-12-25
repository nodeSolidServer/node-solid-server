// Integration test: request bodies read into memory have a size limit
// (maxRequestBody, 1mb by default) and are answered with 413 past it
import { describe, it } from 'mocha'
import path from 'path'
import { fileURLToPath } from 'url'
import { rm } from '../utils.mjs'

import ldnode from '../../index.mjs'
import supertest from 'supertest'
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// A SPARQL update of exactly `size` bytes (a comment pads it)
function updateOfSize (size) {
  const update = 'INSERT DATA { <> <http://example.org/p> "v" . }\n'
  const padding = size - update.length - 2
  return update + '#' + 'x'.repeat(padding) + '\n'
}

describe('maxRequestBody', function () {
  describe('default (1mb)', function () {
    const ldp = ldnode({
      root: path.join(__dirname, '../resources/sampleContainer'),
      webid: false
    })
    const server = supertest(ldp)

    it('should accept a PATCH body of 1mb', function (done) {
      server.patch('/maxRequestBody-ok.ttl')
        .set('content-type', 'application/sparql-update')
        .send(updateOfSize(1024 * 1024))
        .expect(201)
        .end(function (err) {
          rm('sampleContainer/maxRequestBody-ok.ttl')
          done(err)
        })
    })

    it('should answer 413 for a PATCH body over 1mb', function (done) {
      server.patch('/maxRequestBody-ok.ttl')
        .set('content-type', 'application/sparql-update')
        .send(updateOfSize(1024 * 1024 + 1))
        .expect(413)
        .end(done)
    })

    it('should answer 413 for an ACL PUT body over 1mb', function (done) {
      server.put('/maxRequestBody.acl')
        .set('content-type', 'text/turtle')
        .send('<#a> <#b> "' + 'x'.repeat(1024 * 1024) + '" .')
        .expect(413)
        .end(done)
    })

    it('should stream a resource PUT over 1mb', function (done) {
      server.put('/maxRequestBody.ttl')
        .set('content-type', 'text/turtle')
        .send('<#a> <#b> "' + 'x'.repeat(2 * 1024 * 1024) + '" .')
        .expect(201)
        .end(function (err) {
          rm('sampleContainer/maxRequestBody.ttl')
          done(err)
        })
    })
  })

  describe('configured (--max-request-body, maxRequestBody)', function () {
    const ldp = ldnode({
      root: path.join(__dirname, '../resources/sampleContainer'),
      webid: false,
      maxRequestBody: '2kb'
    })
    const server = supertest(ldp)

    it('should accept a PATCH body under the configured size', function (done) {
      server.patch('/maxRequestBody-small.ttl')
        .set('content-type', 'application/sparql-update')
        .send(updateOfSize(2048))
        .expect(201)
        .end(function (err) {
          rm('sampleContainer/maxRequestBody-small.ttl')
          done(err)
        })
    })

    it('should answer 413 for a PATCH body over the configured size', function (done) {
      server.patch('/maxRequestBody-small.ttl')
        .set('content-type', 'application/sparql-update')
        .send(updateOfSize(2049))
        .expect(413)
        .end(done)
    })
  })
})
