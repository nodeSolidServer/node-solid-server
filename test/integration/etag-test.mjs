import { expect } from 'chai'
import fs from 'fs'
import { join } from 'path'
import { setupSupertestServer } from '../utils.mjs'
import { clearAclCache } from '../../lib/acl-checker.mjs'

const __dirname = import.meta.dirname
const root = join(__dirname, '../resources/etag')
// Own serverUri and WebID: the ACL checker caches ACL documents globally by
// URL, so sharing the default https://localhost:8443 with other suites makes
// them read each other's .acl fixture
const serverUri = 'https://localhost:8445'
const USER = `${serverUri}/profile/card#me`

const STRONG_ETAG = /^"[^"]+"$/ // quoted, no W/ prefix

const rootAcl = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization;
  acl:agent <${USER}>;
  acl:accessTo </>;
  acl:default </>;
  acl:mode acl:Read, acl:Write, acl:Append, acl:Control.
`

const turtle = (name) => `<> <http://schema.org/name> "${name}".\n`

describe('Entity tags', function () {
  let request

  before(function () {
    this.timeout(20000)
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(join(root, 'container'), { recursive: true })
    // An index.html keeps the server from copying its welcome page
    // templates (and their root .acl) over the fixture
    fs.writeFileSync(join(root, 'index.html'), '')
    fs.writeFileSync(join(root, '.acl'), rootAcl)
    fs.writeFileSync(join(root, 'resource.ttl'), turtle('Initial'))
    fs.writeFileSync(join(root, 'container/child.ttl'), turtle('Child'))
    clearAclCache()
    request = setupSupertestServer({
      root,
      serverUri,
      multiuser: false,
      webid: true,
      sslKey: join(__dirname, '../keys/key.pem'),
      sslCert: join(__dirname, '../keys/cert.pem'),
      forceUser: USER
    })
  })

  after(function () {
    clearAclCache()
    fs.rmSync(root, { recursive: true, force: true })
  })

  describe('on a GET request', function () {
    it('returns a strong ETag', async () => {
      const res = await request.get('/resource.ttl')
      expect(res.status).to.equal(200)
      expect(res.headers.etag).to.match(STRONG_ETAG)
    })

    it('returns the same ETag on HEAD as on GET', async () => {
      const get = await request.get('/resource.ttl')
      const head = await request.head('/resource.ttl')
      expect(get.headers.etag).to.match(STRONG_ETAG)
      expect(head.headers.etag).to.equal(get.headers.etag)
    })

    it('returns the same ETag for a container on GET and HEAD', async () => {
      const get = await request.get('/container/')
      const head = await request.head('/container/')
      expect(get.headers.etag).to.match(STRONG_ETAG)
      expect(head.headers.etag).to.equal(get.headers.etag)
    })

    it('changes the ETag of a container when a child changes', async () => {
      const before = (await request.get('/container/')).headers.etag
      const put = await request.put('/container/child.ttl')
        .set('content-type', 'text/turtle')
        .send(turtle('Child changed'))
      expect(put.status).to.equal(204)
      const after = (await request.get('/container/')).headers.etag
      expect(after).to.not.equal(before)
    })
  })

  describe('on a conditional GET', function () {
    it('answers 304 when If-None-Match matches the current ETag', async () => {
      const { headers: { etag } } = await request.get('/resource.ttl')
      const res = await request.get('/resource.ttl').set('If-None-Match', etag)
      expect(res.status).to.equal(304)
      expect(res.headers.etag).to.equal(etag)
      expect(res.text).to.equal('')
    })

    it('answers 200 when If-None-Match does not match', async () => {
      const res = await request.get('/resource.ttl').set('If-None-Match', '"stale"')
      expect(res.status).to.equal(200)
    })

    it('answers 304 when If-Modified-Since is not older than the resource', async () => {
      const { headers: { 'last-modified': lastModified } } = await request.get('/resource.ttl')
      const res = await request.get('/resource.ttl').set('If-Modified-Since', lastModified)
      expect(res.status).to.equal(304)
    })

    it('answers 200 when the resource changed after If-Modified-Since', async () => {
      const past = new Date(Date.now() - 60 * 60 * 1000).toUTCString()
      const res = await request.get('/resource.ttl').set('If-Modified-Since', past)
      expect(res.status).to.equal(200)
    })
  })

  describe('on a PUT request', function () {
    it('advertises the ETag of the new state of the resource', async () => {
      const res = await request.put('/resource.ttl')
        .set('content-type', 'text/turtle')
        .send(turtle('First write'))
      expect(res.status).to.equal(204)
      expect(res.headers.etag).to.match(STRONG_ETAG)
      const { headers } = await request.get('/resource.ttl')
      expect(headers.etag).to.equal(res.headers.etag)
    })

    it('succeeds when If-Match matches the current ETag', async () => {
      const { headers: { etag } } = await request.get('/resource.ttl')
      const res = await request.put('/resource.ttl')
        .set('content-type', 'text/turtle')
        .set('If-Match', etag)
        .send(turtle('Matched'))
      expect(res.status).to.equal(204)
      expect(res.headers.etag).to.not.equal(etag)
    })

    it('fails with 412 when If-Match is stale, and leaves the resource untouched', async () => {
      const { headers: { etag } } = await request.get('/resource.ttl')
      const res = await request.put('/resource.ttl')
        .set('content-type', 'text/turtle')
        .set('If-Match', `"stale"`)
        .send(turtle('Should not be stored'))
      expect(res.status).to.equal(412)
      const { text } = await request.get('/resource.ttl')
      expect(text).to.include('Matched')
      expect(text).to.not.include('Should not be stored')
      expect(etag).to.match(STRONG_ETAG)
    })

    it('accepts a list of ETags in If-Match', async () => {
      const { headers: { etag } } = await request.get('/resource.ttl')
      const res = await request.put('/resource.ttl')
        .set('content-type', 'text/turtle')
        .set('If-Match', `"other", ${etag}`)
        .send(turtle('From a list'))
      expect(res.status).to.equal(204)
    })

    it('accepts If-Match: * on an existing resource', async () => {
      const res = await request.put('/resource.ttl')
        .set('content-type', 'text/turtle')
        .set('If-Match', '*')
        .send(turtle('Star'))
      expect(res.status).to.equal(204)
    })

    it('fails with 412 on If-Match: * when the resource does not exist', async () => {
      const res = await request.put('/does-not-exist.ttl')
        .set('content-type', 'text/turtle')
        .set('If-Match', '*')
        .send(turtle('Star'))
      expect(res.status).to.equal(412)
    })

    it('fails with 412 on a weak ETag in If-Match', async () => {
      const { headers: { etag } } = await request.get('/resource.ttl')
      const res = await request.put('/resource.ttl')
        .set('content-type', 'text/turtle')
        .set('If-Match', `W/${etag}`)
        .send(turtle('Weak'))
      expect(res.status).to.equal(412)
    })
  })

  describe('on a PATCH request', function () {
    it('rejects a stale If-Match', async () => {
      const { headers: { etag } } = await request.get('/resource.ttl')
      await request.put('/resource.ttl')
        .set('content-type', 'text/turtle')
        .send(turtle('Changed before the patch'))
      const res = await request.patch('/resource.ttl')
        .set('content-type', 'application/sparql-update')
        .set('If-Match', etag)
        .send('DELETE WHERE { <> ?p ?o }')
      expect(res.status).to.equal(412)
    })

    it('accepts a matching If-Match and advertises the new ETag', async () => {
      const { headers: { etag } } = await request.get('/resource.ttl')
      const res = await request.patch('/resource.ttl')
        .set('content-type', 'application/sparql-update')
        .set('If-Match', etag)
        .send('INSERT DATA { <> <http://schema.org/name> "Patched" }')
      expect(res.status).to.equal(200)
      expect(res.headers.etag).to.match(STRONG_ETAG)
      expect(res.headers.etag).to.not.equal(etag)
    })
  })

  describe('on a POST request', function () {
    it('advertises the ETag of the created resource', async () => {
      const res = await request.post('/container/')
        .set('content-type', 'text/turtle')
        .set('Slug', 'posted')
        .send(turtle('Posted'))
      expect(res.status).to.equal(201)
      expect(res.headers.etag).to.match(STRONG_ETAG)
      const { headers } = await request.get(res.headers.location)
      expect(headers.etag).to.equal(res.headers.etag)
    })
  })

  describe('on a DELETE request', function () {
    it('rejects a stale If-Match', async () => {
      await request.put('/deleteme.ttl')
        .set('content-type', 'text/turtle')
        .send(turtle('To delete'))
      const { headers: { etag } } = await request.get('/deleteme.ttl')
      await request.put('/deleteme.ttl')
        .set('content-type', 'text/turtle')
        .send(turtle('To delete, but changed'))
      const res = await request.delete('/deleteme.ttl').set('If-Match', etag)
      expect(res.status).to.equal(412)
    })

    it('accepts a matching If-Match', async () => {
      const { headers: { etag } } = await request.get('/deleteme.ttl')
      const res = await request.delete('/deleteme.ttl').set('If-Match', etag)
      expect(res.status).to.equal(200)
      const gone = await request.get('/deleteme.ttl')
      expect(gone.status).to.equal(404)
    })
  })
})
