const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanPublicWebsiteUrl } = require('../lib/audit-utils');

class TestHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

test('normalizes a public URL and removes its fragment', () => {
  assert.equal(
    cleanPublicWebsiteUrl('https://Example.com/a-page#section', TestHttpsError),
    'https://example.com/a-page'
  );
});

test('allows a public HTTP URL', () => {
  assert.equal(cleanPublicWebsiteUrl('http://example.org/', TestHttpsError), 'http://example.org/');
});

test('rejects private and local destinations', () => {
  const blocked = [
    'http://localhost/',
    'http://printer.local/',
    'http://127.0.0.1/',
    'http://10.2.3.4/',
    'http://172.20.1.1/',
    'http://192.168.1.2/',
    'http://169.254.169.254/',
    'http://100.64.0.1/',
    'http://[::1]/',
    'file:///etc/passwd',
  ];
  for (const url of blocked) {
    assert.throws(() => cleanPublicWebsiteUrl(url, TestHttpsError), error => error.code === 'invalid-argument', url);
  }
});

test('rejects URLs with credentials or invalid syntax', () => {
  for (const url of ['https://user:pass@example.com/', 'not a URL']) {
    assert.throws(() => cleanPublicWebsiteUrl(url, TestHttpsError), error => error.code === 'invalid-argument', url);
  }
});
