// Host-permission pattern used when following a feed: the host and its subdomains (example.com
// ↔ www.example.com redirects are common), any scheme. IP addresses and single-label hosts
// (localhost) can't take a "*." wildcard, so they get the exact host.
export function originPattern(url) {
  const host = new URL(url).hostname;
  if (/^\[|^\d+(\.\d+){3}$/.test(host) || !host.includes('.')) return `*://${host}/*`;
  return `*://*.${host.replace(/^www\./, '')}/*`;
}
