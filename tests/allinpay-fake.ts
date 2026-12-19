// 仿通联收银宝（用例用，docs/ALLINPAY.md 第 4.5 节）：本机起一个 HTTP 服务，照《统一下单 API》的规矩回答——
// 验请求签名（商户公钥）、回包签名（「通联」私钥）、单号全商户唯一（重复回 3888）、关单要下单满 5 分钟、退款要到账满 5 分钟、
// 撤销只能当天整笔、退款合计不超过原交易。我们的代码违反哪条，这里就按通联会有的反应回（并记进 violations，用例断言它是空的）。
//
// 付款码尾号定这一笔怎么走（和模拟实现的尾号是两套，这里要仿通联特有的情形）：
//   · …0000 余额不足（trxstatus 3045）；
//   · …1111 要客人输密码：先回 2000，第 2 次查询到账；
//   · …2222 一直 2000（直到关单）；
//   · …4444 通联没受理（retcode FAIL，没有这笔）；
//   · …5555 到账了，但回包发不回来（我们这边超时）；之后查询是到账；
//   · …6666 请求没到通联（连接断了，也没有这笔）；
//   · …7777 回包签名是坏的；
//   · …8880 回包金额和请求不一样；
//   · …9990 SYSTEMERR；
//   · 其余直接到账。
// 退款怎么走由用例排队（refundScript）：不排就成功。
import { createSign, createVerify, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { allinpaySignContent, type AllinpayConfig } from '../src/server/integrations/allinpay';

type Fields = Record<string, string>;
export type RefundStep =
  | 'ok'
  /** 受理了、还在处理（2000）；之后查询是成功 */
  | 'processing'
  /** 退成了，但回包发不回来 */
  | 'lost-done'
  /** 请求没到通联 */
  | 'lost'
  /** 余额不足（3008），记成一笔失败的交易（这个编号不能再用） */
  | 'fail-3008'
  /** 退款繁忙（3024），同样记成失败的交易 */
  | 'busy-3024'
  /** 撤销异常（3089） */
  | 'fail-3089'
  /** 没受理（retcode FAIL），不留交易 */
  | 'reject';

interface Trx {
  reqsn: string;
  trxid: string;
  kind: 'pay' | 'refund' | 'cancel';
  trxcode: string;
  amount: number;
  /** 0000 / 2000 / 3xxx */
  status: string;
  errmsg?: string;
  createdAt: number;
  fintime?: number;
  /** 收款：付款码尾号；查过几次；已退多少；撤销了没有 */
  tail?: string;
  queries: number;
  refunded: number;
  cancelled: boolean;
  /** 退款：处理中的在第几次查询时变成功 */
  settleOnQuery?: number;
}

const stamp = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().replaceAll(/[-:T]/g, '').slice(0, 14);
const shDay = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);

export interface AllinpayFake {
  /** 给适配器用的配置（地址指到这个服务） */
  config: AllinpayConfig;
  /** 换钟（毫秒偏移）：仿通联与适配器用同一个钟 */
  advance(ms: number): void;
  now(): number;
  /** 收到的每一次请求（路径 + 字段，付款码也在里面，用例核对用） */
  calls: { path: string; fields: Fields }[];
  /** 我们的代码违反通联规矩的地方（用例断言是空的） */
  violations: string[];
  /** 下一次退款 / 撤销请求怎么走（先进先出；空了就成功） */
  refundScript: RefundStep[];
  /** 仿通联这边记的那一笔（收款、退款、撤销都按单号查） */
  trx(reqsn: string): Trx | undefined;
  /** 直接放一笔收款进去（仿「请求到了、我们没收到回包」之类已经存在的交易） */
  seedPay(reqsn: string, amount: number, status: string, ageMs?: number): void;
  /** 查询「没有这笔」时用 retcode FAIL 回（默认用 trxstatus 1001） */
  notFoundAsFail: boolean;
  close(): Promise<void>;
}

export async function startAllinpayFake(opts: { timeouts?: AllinpayConfig['timeouts'] } = {}): Promise<AllinpayFake> {
  const merchant = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const platform = generateKeyPairSync('rsa', { modulusLength: 1024 });
  const cusid = '990440148166000';
  const appid = '00000051';
  let offset = 0;
  const now = () => Date.now() + offset;
  const trxs = new Map<string, Trx>();
  const calls: AllinpayFake['calls'] = [];
  const violations: string[] = [];
  const refundScript: RefundStep[] = [];
  let seq = 0;
  const nextTrxid = () => `1120${String(Date.now()).slice(-8)}${String((seq += 1)).padStart(8, '0')}`;
  const fake = { notFoundAsFail: false };

  const sign = (f: Fields, key: KeyObject = platform.privateKey): Fields => ({ ...f, sign: createSign('RSA-SHA1').update(allinpaySignContent(f), 'utf8').sign(key, 'base64') });
  const ok = (f: Fields) => sign({ retcode: 'SUCCESS', cusid, appid, randomstr: String(Math.random()).slice(2, 12), ...f });
  const rejected = (retmsg: string): Fields => ({ retcode: 'FAIL', retmsg });

  const payFields = (t: Trx): Fields => ({
    trxid: t.trxid,
    chnltrxid: `42000${t.trxid}`,
    reqsn: t.reqsn,
    trxstatus: t.status,
    trxcode: t.trxcode,
    trxamt: String(t.amount),
    initamt: String(t.amount),
    ...(t.fintime ? { fintime: stamp(t.fintime) } : {}),
    ...(t.errmsg ? { errmsg: t.errmsg } : {}),
  });
  const refundFields = (t: Trx): Fields => ({
    trxid: t.trxid,
    reqsn: t.reqsn,
    trxstatus: t.status,
    trxcode: t.trxcode,
    trxamt: String(t.amount),
    ...(t.fintime ? { fintime: stamp(t.fintime) } : {}),
    ...(t.errmsg ? { errmsg: t.errmsg } : {}),
  });

  /** 返回 null = 不回包（连接直接断） */
  const handle = (path: string, f: Fields): Fields | null | 'hang' => {
    const verify = createVerify('RSA-SHA1').update(allinpaySignContent(f), 'utf8');
    if (!f.sign || !verify.verify(merchant.publicKey, f.sign, 'base64')) return rejected('签名错误');
    if (f.cusid !== cusid || f.appid !== appid || f.signtype !== 'RSA' || !f.randomstr) return rejected('参数错误');

    if (path === '/apiweb/unitorder/scanqrpay') {
      const tail = (f.authcode ?? '').slice(-4);
      if (tail === '6666') return null;
      if (tail === '4444') return rejected('商户未开通该产品');
      if (tail === '9990') return { retcode: 'SYSTEMERR', retmsg: '系统繁忙' };
      let info: { termno?: string; devicetype?: string };
      try {
        info = JSON.parse(f.terminfo ?? '') as typeof info;
      } catch {
        return rejected('terminfo 格式错误');
      }
      if (!/^\d{8}$/.test(info.termno ?? '') || !/^\d{2}$/.test(info.devicetype ?? '')) return rejected('终端信息不完整');
      if (!/^\d+$/.test(f.trxamt ?? '') || !f.reqsn || !/^\d{16,24}$/.test(f.authcode ?? '')) return rejected('参数错误');
      if (trxs.has(f.reqsn)) return ok({ reqsn: f.reqsn, trxstatus: '3888', errmsg: '流水号重复' });
      const t: Trx = {
        reqsn: f.reqsn,
        trxid: nextTrxid(),
        kind: 'pay',
        trxcode: /^1[0-5]/.test(f.authcode!) ? 'VSP501' : 'VSP511',
        amount: Number(f.trxamt),
        status: '0000',
        createdAt: now(),
        fintime: now(),
        tail,
        queries: 0,
        refunded: 0,
        cancelled: false,
      };
      if (tail === '0000') Object.assign(t, { status: '3045', errmsg: '余额不足', fintime: undefined });
      if (tail === '1111' || tail === '2222') Object.assign(t, { status: '2000', fintime: undefined });
      trxs.set(t.reqsn, t);
      if (tail === '5555') return 'hang';
      if (tail === '7777') return { ...ok(payFields(t)), sign: 'AAAA' };
      if (tail === '8880') return ok({ ...payFields(t), trxamt: String(t.amount + 1), initamt: String(t.amount + 1) });
      return ok(payFields(t));
    }

    if (path === '/apiweb/tranx/query') {
      const t = trxs.get(f.reqsn ?? '');
      if (!t) return fake.notFoundAsFail ? rejected('交易不存在') : ok({ trxstatus: '1001', errmsg: '交易不存在' });
      t.queries += 1;
      if (t.kind === 'pay') {
        if (t.tail === '1111' && t.status === '2000' && t.queries >= 2) Object.assign(t, { status: '0000', fintime: now() });
        return ok(payFields(t));
      }
      if (t.status === '2000' && t.settleOnQuery !== undefined && t.queries >= t.settleOnQuery) Object.assign(t, { status: '0000', fintime: now() });
      return ok(refundFields(t));
    }

    if (path === '/apiweb/tranx/close') {
      const t = trxs.get(f.oldreqsn ?? '');
      if (!t || t.kind !== 'pay') return rejected('原交易不存在');
      if (now() - t.createdAt < 5 * 60_000) {
        violations.push(`关单太早：${f.oldreqsn} 下单才 ${Math.round((now() - t.createdAt) / 1000)} 秒`);
        return ok({ trxstatus: '3999', errmsg: '订单状态同步中' });
      }
      if (t.status === '0000') return ok({ trxstatus: '3999', errmsg: '交易已支付，不能关闭' });
      Object.assign(t, { status: '3088', errmsg: '交易未支付' });
      return ok({ trxstatus: '0000' });
    }

    if (path === '/apiweb/tranx/cancel' || path === '/apiweb/tranx/refund') {
      const kind = path.endsWith('cancel') ? 'cancel' : 'refund';
      if (!f.reqsn || !/^\d+$/.test(f.trxamt ?? '')) return rejected('参数错误');
      if (!!f.oldreqsn === !!f.oldtrxid) return rejected('oldreqsn 和 oldtrxid 必填其一');
      const orig = [...trxs.values()].find((x) => x.kind === 'pay' && (f.oldtrxid ? x.trxid === f.oldtrxid : x.reqsn === f.oldreqsn));
      const step = refundScript.shift() ?? 'ok';
      if (step === 'lost') return null;
      if (step === 'reject') return rejected('请求频繁，请稍后再试');
      if (trxs.has(f.reqsn)) return ok({ reqsn: f.reqsn, trxstatus: '3888', errmsg: '流水号重复' });
      if (!orig || orig.status !== '0000') return rejected('原交易不存在或未支付');
      const amount = Number(f.trxamt);
      const t: Trx = {
        reqsn: f.reqsn,
        trxid: nextTrxid(),
        kind,
        trxcode: kind === 'cancel' ? 'VSP502' : 'VSP503',
        amount,
        status: '0000',
        createdAt: now(),
        fintime: now(),
        queries: 0,
        refunded: 0,
        cancelled: false,
      };
      const fail = (status: string, errmsg: string) => Object.assign(t, { status, errmsg, fintime: undefined });
      if (kind === 'cancel') {
        if (amount !== orig.amount || orig.refunded > 0) fail('3999', '撤销金额必须等于原交易金额');
        else if (shDay(orig.fintime!) !== shDay(now())) {
          violations.push(`撤销了隔天的交易：${orig.reqsn}`);
          fail('3999', '只能撤销当天的交易');
        }
      } else {
        if (now() - orig.fintime! < 5 * 60_000) {
          violations.push(`退款太早：${orig.reqsn} 到账才 ${Math.round((now() - orig.fintime!) / 1000)} 秒`);
          fail('3999', '订单状态同步中');
        } else if (orig.cancelled || orig.refunded + amount > orig.amount) fail('3999', '退款金额超过可退金额');
      }
      if (t.status === '0000') {
        if (step === 'fail-3008') fail('3008', '商户余额不足');
        else if (step === 'busy-3024') fail('3024', '退款繁忙,请稍后再试');
        else if (step === 'fail-3089') fail('3089', '撤销异常');
        else if (step === 'processing') Object.assign(t, { status: '2000', fintime: undefined, settleOnQuery: 1 });
      }
      trxs.set(t.reqsn, t);
      // 处理中的到查询时才算退成；成功的当场记到原交易上
      if (t.status === '0000' || t.status === '2000') {
        orig.refunded += amount;
        if (kind === 'cancel') orig.cancelled = true;
      }
      if (step === 'lost-done') return 'hang';
      return ok(refundFields(t));
    }
    return rejected(`没有这个接口 ${path}`);
  };

  const body = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let s = '';
      req.setEncoding('utf8');
      req.on('data', (c: string) => (s += c));
      req.on('end', () => resolve(s));
    });
  const hanging = new Set<IncomingMessage['socket']>();
  const server: Server = createServer((req, res) => {
    void body(req).then((raw) => {
      const fields = Object.fromEntries(new URLSearchParams(raw)) as Fields;
      const path = req.url ?? '';
      calls.push({ path: path.replace('/apiweb', ''), fields });
      if (req.method !== 'POST' || !String(req.headers['content-type']).startsWith('application/x-www-form-urlencoded')) {
        res.writeHead(400).end();
        return;
      }
      const r = handle(path, fields);
      if (r === null) req.socket.destroy();
      else if (r === 'hang') hanging.add(req.socket);
      else res.writeHead(200, { 'content-type': 'application/json;charset=UTF-8' }).end(JSON.stringify(r));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  return Object.assign(fake, {
    config: {
      env: 'test' as const,
      apiBase: `http://127.0.0.1:${port}/apiweb`,
      cusid,
      appid,
      orgid: null,
      privateKey: merchant.privateKey,
      publicKey: platform.publicKey,
      terminfo: { termno: '00000001', devicetype: '11', deviceip: '203.0.113.9' },
      subbranch: null,
      timeouts: opts.timeouts ?? { pay: 600, query: 600, refund: 600 },
      now,
    },
    advance: (ms: number) => {
      offset += ms;
    },
    now,
    calls,
    violations,
    refundScript,
    trx: (reqsn: string) => trxs.get(reqsn),
    seedPay: (reqsn: string, amount: number, status: string, ageMs = 0) => {
      trxs.set(reqsn, {
        reqsn,
        trxid: nextTrxid(),
        kind: 'pay',
        trxcode: 'VSP501',
        amount,
        status,
        createdAt: now() - ageMs,
        ...(status === '0000' ? { fintime: now() - ageMs } : {}),
        queries: 0,
        refunded: 0,
        cancelled: false,
      });
    },
    close: async () => {
      for (const s of hanging) s.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  });
}
