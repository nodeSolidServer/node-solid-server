import { describe, it } from 'mocha'
import chai from 'chai'
import chaiAsPromised from 'chai-as-promised'
import dns from 'dns'
import nock from 'nock'
import path from 'path'
import { fileURLToPath } from 'url'

import ACLChecker, { fetchLocalOrRemote } from '../../lib/acl-checker.mjs'

const { expect } = chai
chai.use(chaiAsPromised)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const groupListing = path.join(__dirname, '../resources/accounts-acl/tim.localhost/group/test-folder/group-listing.ttl')

const options = { fetch: (url, callback) => {} }

describe('ACLChecker unit test', () => {
  describe('getPossibleACLs', () => {
    it('returns all possible ACLs of the root', () => {
      const aclChecker = new ACLChecker('http://ex.org/', options)
      expect(aclChecker.getPossibleACLs()).to.deep.equal([
        'http://ex.org/.acl'
      ])
    })

    it('returns all possible ACLs of a regular file', () => {
      const aclChecker = new ACLChecker('http://ex.org/abc/def/ghi', options)
      expect(aclChecker.getPossibleACLs()).to.deep.equal([
        'http://ex.org/abc/def/ghi.acl',
        'http://ex.org/abc/def/.acl',
        'http://ex.org/abc/.acl',
        'http://ex.org/.acl'
      ])
    })

    it('returns all possible ACLs of an ACL file', () => {
      const aclChecker = new ACLChecker('http://ex.org/abc/def/ghi.acl', options)
      expect(aclChecker.getPossibleACLs()).to.deep.equal([
        'http://ex.org/abc/def/ghi.acl',
        'http://ex.org/abc/def/.acl',
        'http://ex.org/abc/.acl',
        'http://ex.org/.acl'
      ])
    })

    it('returns all possible ACLs of a directory', () => {
      const aclChecker = new ACLChecker('http://ex.org/abc/def/ghi/', options)
      expect(aclChecker.getPossibleACLs()).to.deep.equal([
        'http://ex.org/abc/def/ghi/.acl',
        'http://ex.org/abc/def/.acl',
        'http://ex.org/abc/.acl',
        'http://ex.org/.acl'
      ])
    })
  })

  describe('fetchLocalOrRemote', () => {
    const serverUri = 'https://localhost:7777'
    const groupDocument = '<#us> <http://www.w3.org/2006/vcard/ns#hasMember> <https://tim.localhost:7777/profile/card#me> .\n'

    // pretends that every host name is served by a public address
    function withPublicLookup (body) {
      const lookup = dns.promises.lookup
      dns.promises.lookup = async () => ({ address: '93.184.216.34', family: 4 })
      return Promise.resolve().then(body).finally(() => { dns.promises.lookup = lookup })
    }

    // a document of this server is read from disk, so the mapper is used
    const localMapper = {
      mapUrlToFile: async () => ({ path: groupListing, contentType: 'text/turtle' })
    }

    it('reads a group document of this server from disk', async () => {
      const mapped = []
      const mapper = {
        mapUrlToFile: async ({ url }) => {
          mapped.push(url)
          return { path: groupListing, contentType: 'text/turtle' }
        }
      }
      const url = 'https://tim.localhost:7777/group/test-folder/group-listing.ttl'
      const graph = await fetchLocalOrRemote(mapper, serverUri)(url)

      expect(mapped).to.deep.equal([url])
      expect(graph.statementsMatching(null, null, null).length).to.be.above(0)
    })

    it('refuses a group document on a reserved address instead of reading it from disk', async () => {
      let mapped = false
      const mapper = {
        mapUrlToFile: async () => {
          mapped = true
          throw new Error('unexpected local read')
        }
      }
      const url = 'http://127.0.0.1:7777/group/test-folder/group-listing.ttl'

      await expect(fetchLocalOrRemote(mapper, serverUri)(url)).to.be.rejectedWith(/reserved address/)
      expect(mapped).to.be.false
    })

    it('refuses a group document of another protocol than http or https', async () => {
      await expect(fetchLocalOrRemote(localMapper, serverUri)('ftp://example.org/group.ttl'))
        .to.be.rejectedWith(/not supported/)
    })

    it('fetches a group document of a public server', async () => {
      await withPublicLookup(async () => {
        nock('https://example.org')
          .get('/group.ttl')
          .reply(200, groupDocument, { 'content-type': 'text/turtle' })
        const graph = await fetchLocalOrRemote(localMapper, serverUri)('https://example.org/group.ttl')

        expect(graph.statementsMatching(null, null, null).length).to.equal(1)
      })
    })

    it('refuses a group document of a server that does not answer 200', async () => {
      await withPublicLookup(async () => {
        nock('https://example.org').get('/missing.ttl').reply(404)
        await expect(fetchLocalOrRemote(localMapper, serverUri)('https://example.org/missing.ttl'))
          .to.be.rejectedWith(/status 404/)
      })
    })

    it('refuses a group document that is too large', async () => {
      await withPublicLookup(async () => {
        nock('https://example.org')
          .get('/huge.ttl')
          .reply(200, 'x'.repeat(1024 * 1024 + 1), { 'content-type': 'text/turtle' })
        await expect(fetchLocalOrRemote(localMapper, serverUri)('https://example.org/huge.ttl'))
          .to.be.rejectedWith(/more than/)
      })
    })
  })
})
