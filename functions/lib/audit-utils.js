const { isIP } = require('node:net');

function cleanPublicWebsiteUrl(value, HttpsError) {
  if (!value) return '';
  let url;
  try {
    url = new URL(String(value).trim());
  } catch (error) {
    throw new HttpsError('invalid-argument', 'Enter a valid website URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new HttpsError('invalid-argument', 'Only public HTTP or HTTPS website URLs are supported.');
  }
  const hostname = url.hostname.toLowerCase();
  if (!hostname.includes('.') || ['localhost', 'metadata.google.internal'].includes(hostname) || /\.(local|internal|localhost|test)$/.test(hostname)) {
    throw new HttpsError('invalid-argument', 'Private and local network addresses cannot be audited.');
  }
  const ipVersion = isIP(hostname);
  if (ipVersion === 6) throw new HttpsError('invalid-argument', 'IP-address URLs cannot be audited.');
  if (ipVersion === 4) {
    const [first, second, third] = hostname.split('.').map(Number);
    const privateAddress = first === 10 || first === 127 || first === 0 || first >= 224 ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 192 && second === 0 && third === 0) ||
      (first === 198 && (second === 18 || second === 19));
    if (privateAddress) throw new HttpsError('invalid-argument', 'Private network addresses cannot be audited.');
  }
  url.hash = '';
  return url.toString();
}

module.exports = { cleanPublicWebsiteUrl };
