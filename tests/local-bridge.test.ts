// 本机设备服务（Windows 外壳里跑的桥，docs/STORE_APPS.md 第 4 节）：真的起起来，用原始 HTTP 升级请求连上去，
// 核对只接门店系统那个源、Host 只认本机，以及发出的每条报文都能被页面的 parseBridgeMessage 认出来。
import http from 'node:http';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { isLocalHost, normalizeOrigin, startLocalBridge, type LocalBridge } from '../src/server/devices/local-bridge';
import { parseBridgeMessage } from '@shared/devices';

const ORIGIN = 'https://store.example';
let bridge: LocalBridge | null = null;

afterEach(async () => {
  await bridge?.close();
  bridge = null;
});

interface Conn {
  status: number;
  socket?: Duplex;
  next(): Promise<string>;
  send(text: string, masked?: boolean): void;
}

function connect(port: number, headers: Record<string, string>): Promise<Conn> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/',
      headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13', Host: `127.0.0.1:${port}`, ...headers },
    });
    req.on('response', (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, next: () => Promise.reject(new Error('没连上')), send: () => {} });
    });
    req.on('upgrade', (res, socket, head) => {
      expect(res.headers['sec-websocket-accept']).toBe('s3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
      let buf = Buffer.alloc(0);
      const queue: string[] = [];
      const waiters: ((s: string) => void)[] = [];
      const onData = (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          let len = buf[1]! & 0x7f;
          let off = 2;
          if (len === 126) {
            if (buf.length < 4) break;
            len = buf.readUInt16BE(2);
            off = 4;
          }
          if (buf.length < off + len) break;
          const text = buf.subarray(off, off + len).toString('utf8');
          buf = buf.subarray(off + len);
          const w = waiters.shift();
          if (w) w(text);
          else queue.push(text);
        }
      };
      // 101 回应后面紧跟的 hello 可能和回应头一起到（head）
      if (head.length > 0) onData(head);
      socket.on('data', onData);
      resolve({
        status: 101,
        socket,
        next: () => new Promise((r) => (queue.length ? r(queue.shift()!) : waiters.push(r))),
        send: (text, masked = true) => {
          const p = Buffer.from(text);
          const mask = Buffer.from([1, 2, 3, 4]);
          const head = Buffer.from([0x81, (masked ? 0x80 : 0) | p.length]);
          const body = masked ? Buffer.from(p.map((b, i) => b ^ mask[i % 4]!)) : p;
          socket.write(Buffer.concat(masked ? [head, mask, body] : [head, body]));
        },
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('本机设备服务（Windows 外壳的桥）', () => {
  it('门店系统的页面连上先收到 hello，ping 回 pong，读卡、状态、错误报文页面都认得', async () => {
    bridge = await startLocalBridge({
      port: 0,
      origin: `${ORIGIN}/`,
      terminal: 'PC-QT-01',
      version: '1.0.0',
      devices: () => [{ key: 'rc300', kind: 'card_reader', status: 'online' }],
    });
    const c = await connect(bridge.port, { Origin: ORIGIN });
    expect(c.status).toBe(101);
    const hello = parseBridgeMessage(await c.next());
    expect(hello.ok && hello.message).toEqual({ v: 1, type: 'hello', bridge: { terminal: 'PC-QT-01', version: '1.0.0' }, devices: [{ key: 'rc300', kind: 'card_reader', status: 'online' }] });
    c.send(JSON.stringify({ v: 1, type: 'hello', page: 'yuzu' }));
    c.send(JSON.stringify({ v: 1, type: 'ping' }));
    expect(parseBridgeMessage(await c.next())).toEqual({ ok: true, message: { v: 1, type: 'pong' } });
    expect(bridge.clients()).toBe(1);

    bridge.sendCard('rc300', '0012345678');
    const card = parseBridgeMessage(await c.next());
    expect(card.ok && card.message.type === 'card' && card.message.cardNo).toBe('0012345678');
    bridge.sendStatus('rc300', 'offline', 'DEVICE_OFFLINE');
    expect(parseBridgeMessage(await c.next())).toEqual({ ok: true, message: { v: 1, type: 'status', key: 'rc300', status: 'offline', code: 'DEVICE_OFFLINE' } });
    bridge.sendError('rc300', 'READ_FAILED', '串口断开');
    const err = parseBridgeMessage(await c.next());
    expect(err.ok && err.message.type === 'error' && err.message.code).toBe('READ_FAILED');
    c.socket?.destroy();
  });

  it('别的网站、没有 Origin、Host 不是本机的连接一律 403', async () => {
    bridge = await startLocalBridge({ port: 0, origin: ORIGIN, terminal: 'PC', version: '1', devices: () => [] });
    expect((await connect(bridge.port, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await connect(bridge.port, {})).status).toBe(403);
    expect((await connect(bridge.port, { Origin: ORIGIN, Host: `attacker.example:${bridge.port}` })).status).toBe(403);
    expect(bridge.lastRejected()).toContain('拒绝');
    expect(bridge.clients()).toBe(0);
    const ok = await connect(bridge.port, { Origin: 'https://STORE.example:443', Host: `localhost:${bridge.port}` });
    expect(ok.status).toBe(101);
    ok.socket?.destroy();
  });

  it('页面发的帧不带掩码就断开', async () => {
    bridge = await startLocalBridge({ port: 0, origin: ORIGIN, terminal: 'PC', version: '1', devices: () => [] });
    const c = await connect(bridge.port, { Origin: ORIGIN });
    await c.next();
    const closed = new Promise<void>((r) => c.socket!.on('close', () => r()));
    c.send(JSON.stringify({ v: 1, type: 'ping' }), false);
    await closed;
    await new Promise((r) => setTimeout(r, 20));
    expect(bridge.clients()).toBe(0);
  });

  it('只听本机回环地址：从这台机器的局域网地址连不上', async () => {
    bridge = await startLocalBridge({ port: 0, origin: ORIGIN, terminal: 'PC', version: '1', devices: () => [] });
    expect(isLocalHost(`127.0.0.1:${bridge.port}`, bridge.port)).toBe(true);
    expect(isLocalHost(`192.168.1.5:${bridge.port}`, bridge.port)).toBe(false);
    expect(isLocalHost(undefined, bridge.port)).toBe(false);
    const lan = Object.values(networkInterfaces())
      .flat()
      .find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
    // 容器、CI 一般都有一块非回环网卡；真没有就只核上面的 Host 规则
    if (lan) {
      const port = bridge.port;
      const result = await new Promise<string>((resolve) => {
        const s = net.connect({ host: lan, port }, () => {
          s.destroy();
          resolve('connected');
        });
        s.on('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'error'));
      });
      expect(result).toBe('ECONNREFUSED');
    }
  });

  it('升级请求与页面的第一帧一起到（同一个 TCP 包）也照常处理', async () => {
    bridge = await startLocalBridge({ port: 0, origin: ORIGIN, terminal: 'PC', version: '1', devices: () => [] });
    const port = bridge.port;
    const payload = Buffer.from(JSON.stringify({ v: 1, type: 'ping' }));
    const mask = Buffer.from([9, 8, 7, 6]);
    const firstFrame = Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, Buffer.from(payload.map((b, i) => b ^ mask[i % 4]!))]);
    const request =
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${ORIGIN}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n';
    const texts = await new Promise<string[]>((resolve, reject) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => s.write(Buffer.concat([Buffer.from(request), firstFrame])));
      let buf = Buffer.alloc(0);
      s.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const out: string[] = [];
        let rest = buf.subarray(end + 4);
        while (rest.length >= 2 && rest.length >= 2 + (rest[1]! & 0x7f)) {
          const len = rest[1]! & 0x7f;
          out.push(rest.subarray(2, 2 + len).toString('utf8'));
          rest = rest.subarray(2 + len);
        }
        if (out.length >= 2) {
          s.destroy();
          resolve(out);
        }
      });
      s.on('error', reject);
    });
    expect(parseBridgeMessage(texts[0]!).ok && JSON.parse(texts[0]!).type).toBe('hello');
    expect(parseBridgeMessage(texts[1]!)).toEqual({ ok: true, message: { v: 1, type: 'pong' } });
  });

  it('门店系统地址规范成源', () => {
    expect(normalizeOrigin('https://A.Example:443/room?x=1')).toBe('https://a.example');
    expect(normalizeOrigin('store.example:8443')).toBe('https://store.example:8443');
    expect(normalizeOrigin('http://10.0.0.2:80/')).toBe('http://10.0.0.2');
    expect(normalizeOrigin('ftp://x')).toBeNull();
    expect(normalizeOrigin('  ')).toBeNull();
  });
});
