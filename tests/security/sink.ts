/**
 * Ground-truth egress sink: a raw TCP listener that every hostname is mapped to via Chrome's
 * --host-resolver-rules. It records every connection and extracts the HTTP request line or the
 * TLS SNI host, so both plaintext and HTTPS attempts are observed without terminating TLS.
 */
import { createServer, type Server, type Socket } from 'node:net';
import { createSocket } from 'node:dgram';

export type Hit = { first: string; sni: string | null; bytes: Buffer };

function parseSni(b: Buffer): string | null {
  try {
    if (b[0] !== 0x16 || b[5] !== 0x01) return null; // TLS handshake, ClientHello
    let p = 43; // record(5) + hs header(4) + version(2) + random(32)
    p += 1 + b[p]!; // session id
    p += 2 + b.readUInt16BE(p); // cipher suites
    p += 1 + b[p]!; // compression
    const end = p + 2 + b.readUInt16BE(p); p += 2;
    while (p + 4 <= end) {
      const type = b.readUInt16BE(p), len = b.readUInt16BE(p + 2); p += 4;
      if (type === 0) { const nameLen = b.readUInt16BE(p + 3); return b.subarray(p + 5, p + 5 + nameLen).toString('utf8'); }
      p += len;
    }
  } catch { /* malformed */ }
  return null;
}

export type UdpHit = { from: string; bytes: Buffer };
export async function startSink(): Promise<{ port: number; hits: Hit[]; udp: UdpHit[]; close: () => Promise<void> }> {
  const udp: UdpHit[] = [];
  const hits: Hit[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((s) => {
    sockets.add(s);
    let buf = Buffer.alloc(0); let recorded = false;
    const record = () => { if (recorded) return; recorded = true; hits.push({ first: buf.subarray(0, 200).toString('latin1').split('\r\n')[0] ?? '', sni: parseSni(buf), bytes: buf }); };
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]).subarray(0, 16384);
      if (buf.includes('\r\n\r\n') || buf[0] === 0x16) {
        record();
        if (buf[0] !== 0x16) s.end('HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n'); else s.destroy();
      }
    });
    s.on('close', () => { if (buf.length) record(); sockets.delete(s); });
    s.on('error', () => undefined);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  // UDP on the same port number: catches WebRTC/STUN egress, which TCP cannot see (review H1).
  const u = createSocket('udp4');
  u.on('message', (msg, rinfo) => { if (udp.length < 500) udp.push({ from: `${rinfo.address}:${rinfo.port}`, bytes: msg }); });
  await new Promise<void>((r) => u.bind(port, '127.0.0.1', r));
  return { port, hits, udp, close: () => new Promise((r) => { for (const s of sockets) s.destroy(); u.close(); server.close(() => r()); }) };
}
