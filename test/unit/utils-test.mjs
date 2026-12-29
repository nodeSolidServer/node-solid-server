import { describe, it } from 'mocha'
import { assert } from 'chai'

import * as utils from '../../lib/utils.mjs'

const {
  pathBasename,
  stripLineEndings,
  debrack,
  fullUrlForReq,
  getContentType,
  isLocalUrl,
  isReservedAddress
} = utils

describe('Utility functions', function () {
  describe('pathBasename', function () {
    it('should return bar as relative path for /foo/bar', function () {
      assert.equal(pathBasename('/foo/bar'), 'bar')
    })
    it('should return empty as relative path for /foo/', function () {
      assert.equal(pathBasename('/foo/'), '')
    })
    it('should return empty as relative path for /', function () {
      assert.equal(pathBasename('/'), '')
    })
    it('should return empty as relative path for empty path', function () {
      assert.equal(pathBasename(''), '')
    })
    it('should return empty as relative path for undefined path', function () {
      assert.equal(pathBasename(undefined), '')
    })
  })

  describe('stripLineEndings()', () => {
    it('should pass through falsy string arguments', () => {
      assert.equal(stripLineEndings(''), '')
      assert.equal(stripLineEndings(null), null)
      assert.equal(stripLineEndings(undefined), undefined)
    })

    it('should remove line-endings characters', () => {
      let str = '123\n456'
      assert.equal(stripLineEndings(str), '123456')

      str = `123
456`
      assert.equal(stripLineEndings(str), '123456')
    })
  })

  describe('debrack()', () => {
    it('should return null if no string is passed', () => {
      assert.equal(debrack(), null)
    })

    it('should return the string if no brackets are present', () => {
      assert.equal(debrack('test string'), 'test string')
    })

    it('should return the string if less than 2 chars long', () => {
      assert.equal(debrack(''), '')
      assert.equal(debrack('<'), '<')
    })

    it('should remove brackets if wrapping the string', () => {
      assert.equal(debrack('<test string>'), 'test string')
    })
  })

  describe('fullUrlForReq()', () => {
    it('should extract a fully-qualified url from an Express request', () => {
      const req = {
        protocol: 'https:',
        get: (host) => 'example.com',
        baseUrl: '/',
        path: '/resource1',
        query: { sort: 'desc' }
      }

      assert.equal(fullUrlForReq(req), 'https://example.com/resource1?sort=desc')
    })
  })

  describe('getContentType()', () => {
    describe('for Express headers', () => {
      it('should not default', () => {
        assert.equal(getContentType({}), '')
      })

      it('should get a basic content type', () => {
        assert.equal(getContentType({ 'content-type': 'text/html' }), 'text/html')
      })

      it('should get a content type without its charset', () => {
        assert.equal(getContentType({ 'content-type': 'text/html; charset=us-ascii' }), 'text/html')
      })
    })

    describe('for Fetch API headers', () => {
      it('should not default', () => {
        assert.equal(getContentType(new Headers({})), '')
      })

      it('should get a basic content type', () => {
        assert.equal(getContentType(new Headers({ 'content-type': 'text/html' })), 'text/html')
      })

      it('should get a content type without its charset', () => {
        assert.equal(getContentType(new Headers({ 'content-type': 'text/html; charset=us-ascii' })), 'text/html')
      })
    })
  })

  describe('isLocalUrl()', () => {
    it('should accept a URL of the server itself', () => {
      assert.isTrue(isLocalUrl('https://example.com/group.ttl', 'https://example.com'))
    })

    it('should accept a URL of a pod hosted as a subdomain', () => {
      assert.isTrue(isLocalUrl('https://tim.localhost:8443/group.ttl', 'https://localhost:8443'))
    })

    it('should refuse a host name that merely contains the server host name', () => {
      assert.isFalse(isLocalUrl('https://evil-localhost:8443/group.ttl', 'https://localhost:8443'))
      assert.isFalse(isLocalUrl('https://notexample.com/group.ttl', 'https://example.com'))
    })

    it('should refuse a URL whose authority does not parse', () => {
      assert.isFalse(isLocalUrl('https://localhost:8443.evil.example/group.ttl', 'https://localhost:8443'))
    })

    it('should refuse another port', () => {
      assert.isFalse(isLocalUrl('https://tim.localhost:7777/group.ttl', 'https://localhost:8443'))
    })
  })

  describe('isReservedAddress()', () => {
    it('should accept loopback, private and link-local addresses', () => {
      assert.isTrue(isReservedAddress('127.0.0.1'))
      assert.isTrue(isReservedAddress('::1'))
      assert.isTrue(isReservedAddress('0.0.0.0'))
      assert.isTrue(isReservedAddress('10.1.2.3'))
      assert.isTrue(isReservedAddress('172.16.0.1'))
      assert.isTrue(isReservedAddress('192.168.1.1'))
      assert.isTrue(isReservedAddress('169.254.169.254'))
      assert.isTrue(isReservedAddress('fe80::1'))
      assert.isTrue(isReservedAddress('::ffff:127.0.0.1'))
    })

    it('should refuse public addresses', () => {
      assert.isFalse(isReservedAddress('8.8.8.8'))
      assert.isFalse(isReservedAddress('2606:4700:4700::1111'))
    })
  })
})
