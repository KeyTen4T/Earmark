'use strict';
// The desktop's part of keeping sources away from the home network (see src/scrapers/home-network.ts): a public site
// may not send a request on to a home address. The read-along server may be at home, and is asked directly.
const net = require('node:net');

const home = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) home.addSubnet(ip, bits, 'ipv4');

/** Whether an http(s) address names a device at home. `URL` has already put odd spellings into the usual form. */
function isHome(address) {
  let host;
  try { host = new URL(address).hostname.replace(/\.$/, ''); } catch { return true; }
  if (host.startsWith('[')) return !/^\[[23][0-9a-f]{3}:/.test(host) || /^\[(2002:|2001::|2001:0:)/.test(host);
  if (net.isIPv4(host)) return home.check(host, 'ipv4');
  return !host.includes('.') || /\.(localhost|local|localdomain|lan|home|internal|intranet|private|corp|arpa|test)$|(?:^|\.)fritz\.box$/.test(host);
}

/** Decides per request: `before(details)` says whether to stop it, `after(details)` forgets one that ended. */
function redirectGuard() {
  const fromPublic = new Set(); // requests now at a public address
  return {
    before({ id, url, resourceType }) {
      if (!isHome(url)) { fromPublic.add(id); return false; }
      return fromPublic.has(id) || resourceType === 'image'; // no picture of the app's own is at home
    },
    after({ id }) { fromPublic.delete(id); },
  };
}

module.exports = { isHome, redirectGuard };
