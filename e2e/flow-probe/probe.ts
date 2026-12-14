// AI 流程测试员的场景探针（进化线 S2，店主 2026-12-11「要有操作上的进化……会有员工进行流程测试」；docs/EVOLUTION.md 附「流程场景清单」）。
// 不是用例：文件名不叫 *.spec.ts，Playwright 与 CI 都不收它；只给人或后续会话在**一次性演示库**上手动复跑：
//
//   npm run verify -- --serve                                   # 起一次性演示库与应用，记下它打印的地址
//   npx tsx e2e/flow-probe/run.ts --base http://127.0.0.1:<端口> [--device d3,d3s,pad,v3] [--only F01,F02] [--out probe-results]
//
// 每个场景像新员工一样只按界面上的字找路（getByRole / getByText，不用 data-testid、不直接调接口改数据），
// 记：跑通没有、几步、每步耗时、卡在哪一步、页面报错与接口 4xx / 5xx、截图；结果写进 --out 目录的 report.json 与 report.md。
// 红线：只连演示库（拒绝不是本机的地址，并按 /api/public/info 核对 env=development、instance=dev、有演示数据）；会写数据（发牌、结账、充值……），绝不对着测试服、正式服跑。
import type { Browser, BrowserContext, Page } from '@playwright/test';

/** 三台目标设备的四个尺寸（docs/DEVICES.md） */
export const DEVICES = {
  d3: { name: '商米 D3 Pro', viewport: { width: 1920, height: 1080 }, touch: true },
  d3s: { name: '商米 D3 Pro（系统缩放 1.5 倍）', viewport: { width: 1280, height: 720 }, touch: true },
  pad: { name: '小米平板 6S Pro 12.4', viewport: { width: 1355, height: 903 }, touch: true },
  v3: { name: '商米 V3', viewport: { width: 360, height: 800 }, touch: true },
} as const;
export type DeviceKey = keyof typeof DEVICES;

/** 发现的分类（#441 上线周排期：修什么、不修什么） */
export type FindingKind = '缺陷' | '不好懂' | '小差距' | '经营规则' | '大需求';

export interface Finding {
  kind: FindingKind;
  /** 阻断上线：员工照着做会做错账、做不下去，或配置人员配不出开业必需的东西 */
  blocking: boolean;
  text: string;
}

export interface StepRecord {
  name: string;
  ok: boolean;
  ms: number;
  error?: string;
  shot?: string;
}

export interface ScenarioResult {
  id: string;
  title: string;
  device: DeviceKey;
  role: string;
  passed: boolean;
  /** 卡在哪一步（没跑通时） */
  stuckAt?: string;
  steps: StepRecord[];
  findings: Finding[];
  pageErrors: string[];
  apiErrors: string[];
  ms: number;
}

export interface Scenario {
  id: string;
  title: string;
  /** 出自哪份文档（文件与节，或飞书需求文档的小标题） */
  source: string;
  /** 用哪个演示账号登录（docs/EVALUATION.md 第 2 节，密码 yuzu2026） */
  role: string;
  /** 在哪几台设备上跑；不写就是 d3、d3s、pad 三个横屏尺寸 */
  devices?: DeviceKey[];
  run: (ctx: ProbeContext) => Promise<void>;
}

export const PASSWORD = 'yuzu2026';

export class Stuck extends Error {}

export class ProbeContext {
  readonly steps: StepRecord[] = [];
  readonly findings: Finding[] = [];
  readonly pageErrors: string[] = [];
  readonly apiErrors: string[] = [];
  stuckAt?: string;

  constructor(
    readonly page: Page,
    readonly device: DeviceKey,
    private readonly shotDir: string,
    private readonly tag: string,
  ) {
    page.on('pageerror', (e) => this.pageErrors.push(e.message.slice(0, 300)));
    page.on('response', (r) => {
      const u = new URL(r.url());
      if (r.status() >= 400 && u.pathname.startsWith('/api/')) this.apiErrors.push(`${r.status()} ${r.request().method()} ${u.pathname}`);
    });
  }

  get narrow(): boolean {
    return DEVICES[this.device].viewport.width < 800;
  }

  /** 一步：计时；出错截图、记下卡在这一步，后面的步骤不再跑 */
  async step<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const t0 = Date.now();
    try {
      const v = await fn();
      this.steps.push({ name, ok: true, ms: Date.now() - t0 });
      return v;
    } catch (e) {
      const shot = `${this.shotDir}/${this.tag}-step${this.steps.length + 1}.png`;
      await this.page.screenshot({ path: shot, fullPage: false }).catch(() => undefined);
      const error = (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 300);
      this.steps.push({ name, ok: false, ms: Date.now() - t0, error, shot });
      this.stuckAt = name;
      throw new Stuck(name);
    }
  }

  /** 记一条发现（同一场景同一句只记一次） */
  find(kind: FindingKind, text: string, blocking = false): void {
    if (!this.findings.some((f) => f.text === text)) this.findings.push({ kind, blocking, text });
  }

  async shot(name: string): Promise<string> {
    const path = `${this.shotDir}/${this.tag}-${name}.png`;
    await this.page.screenshot({ path }).catch(() => undefined);
    return path;
  }

  /** 页面有没有横向滚动（DEVICES.md：不横向滚动） */
  async checkFits(where: string): Promise<void> {
    const over = await this.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 2) this.find('缺陷', `${where}：${DEVICES[this.device].name} 上横向溢出 ${over} 像素`);
  }
}

export async function login(page: Page, username: string): Promise<void> {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 });
  await page
    .getByText('选一个板块开始工作')
    .or(page.getByRole('navigation', { name: '主导航' }))
    .first()
    .waitFor({ timeout: 30_000 });
}

/** 从门户页或主导航按字找到一个入口：先看主导航，没有的从门户的板块进 */
export async function openNav(page: Page, label: string): Promise<void> {
  if (new URL(page.url()).pathname === '/') {
    await page
      .getByRole('link', { name: /CRM/ })
      .or(page.getByRole('button', { name: /CRM/ }))
      .first()
      .click();
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ timeout: 30_000 });
  }
  const nav = page.getByRole('navigation', { name: '主导航', exact: true });
  // 入口是写着这几个字的链接（data-nav-item 只用来认它在哪一组：组折着时先点开那一组，和人点组名一样）
  const item = nav.locator(`[data-nav-item="${label}"]`).first();
  await item.waitFor({ state: 'attached', timeout: 30_000 });
  if (!(await item.isVisible())) {
    await nav
      .locator('[data-nav-domain]')
      .filter({ has: page.locator(`[data-nav-item="${label}"]`) })
      .locator('[data-nav-toggle]')
      .first()
      .click();
    await item.waitFor({ state: 'visible' });
  }
  await item.click();
}

export async function newContext(browser: Browser, base: string, device: DeviceKey): Promise<BrowserContext> {
  const d = DEVICES[device];
  return browser.newContext({ baseURL: base, viewport: d.viewport, hasTouch: d.touch, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
}

/**
 * 只连本机的一次性演示库（红线：探针、配置员都会写数据，绝不对着测试服、正式服跑）。
 * 本机地址不等于一次性演示库（本机也可能跑着常驻实例，DEPLOY_TEST_SERVER.md 的正式服就绑 127.0.0.1）：
 * 登录、写数据之前先问实例自己。npm run verify -- --serve 起的应用是 APP_ENV=development、没设 YUZU_INSTANCE（报 dev）、
 * 灌了演示数据（demoHint）；正式服、影子、测试服、演练库、门店试用库、常驻演示库（instance=demo）一律拒绝
 */
export async function assertDisposableDemo(base: string): Promise<{ env: string; instance: string }> {
  const host = new URL(base).hostname;
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error(`只连本机的一次性演示库：${host} 不是本机（红线：不连测试服、正式服）`);
  const info = (await fetch(new URL('/api/public/info', base))
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)) as { env?: string; instance?: string; demoHint?: boolean } | null;
  if (!info || info.env !== 'development' || info.instance !== 'dev' || info.demoHint !== true)
    throw new Error(`${base} 不像 npm run verify -- --serve 起的一次性演示库（要 env=development、instance=dev、有演示数据；实际 ${JSON.stringify(info)}）：会发牌、结账、充值、建档，拒绝执行`);
  return { env: info.env, instance: info.instance };
}
