// AI 配置员（进化线 E17，docs/EVOLUTION.md 第 19 节）：照业务描述（brief.json）从门户页开始，像第一次来的配置人员一样
// 只按界面上写着的字找入口（链接、页签上的字和描述里的关键词比，分高的先点），找到新建按钮就照描述填表、保存、看列表里有没有。
// 不记路径、不用 data-testid、不直接调接口：入口挪了、改名了、藏起来了，它就和人一样找不到，报「找不到入口」。
// 打分、排先后、签名、比对、写飞书都在 scripts/config-agent.mjs（有秒级用例）；这里只管浏览器。
import type { Page } from '@playwright/test';
import { HARD_VISITS, MAX_VISITS, fill, label, rank, scoreText, skipLink, type AgentResult, type BriefTask, type Candidate } from '../../scripts/config-agent.mjs';

/**
 * 藏入口（自测用，和前端删掉那个入口一样）：以 / 开头的是页面地址，指到它和它下面各页的链接都不显示；
 * 别的是字，文字里带这几个字的链接、页签、按钮都不显示
 */
export function hideScript(words: string[]): string {
  return `(() => {
    const words = ${JSON.stringify(words)};
    const paths = words.filter((w) => w.startsWith('/'));
    const texts = words.filter((w) => !w.startsWith('/')).map((w) => w.replace(/\\s+/g, ''));
    const hit = (e) => {
      const href = e.getAttribute('href');
      if (href) {
        const path = new URL(href, location.href).pathname;
        if (paths.some((p) => path === p || path.startsWith(p + '/'))) return true;
      }
      const t = (e.textContent || '').replace(/\\s+/g, '');
      return texts.some((w) => t.includes(w));
    };
    const hide = () => {
      for (const e of document.querySelectorAll('a, [role=tab], button')) {
        if (!e.hasAttribute('data-agent-hidden') && hit(e)) {
          e.setAttribute('data-agent-hidden', '');
          e.style.setProperty('display', 'none', 'important');
        }
      }
    };
    new MutationObserver(hide).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href'] });
    document.addEventListener('DOMContentLoaded', hide);
  })();`;
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  // 等请求回来以后再等两帧画完（条件，不是固定的毫秒数；可靠性清单 R27）
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

/** 打开一个候选入口：先到它所在的页面，再依次点页签（和人点的一样） */
async function visit(page: Page, c: Candidate): Promise<boolean> {
  await page.goto(c.url);
  await settle(page);
  for (const tab of c.tabs) {
    const t = page.getByRole('tab', { name: tab, exact: true }).filter({ visible: true }).first();
    if (!(await t.count())) return false;
    await t.click();
    await settle(page);
  }
  return true;
}

/** 这一页上能点的入口：链接（主导航折着的组也算，人会点开组）与页签 */
async function candidates(page: Page): Promise<{ text: string; head: string; href: string | null; tab: boolean }[]> {
  return page.evaluate(() => {
    const out: { text: string; head: string; href: string | null; tab: boolean }[] = [];
    for (const e of document.querySelectorAll('a[href], [role=tab]')) {
      if (e.closest('[data-agent-hidden]')) continue;
      const r = (e as HTMLElement).getBoundingClientRect();
      const visible = r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
      if (!visible && !e.hasAttribute('data-nav-item')) continue;
      const href = e.getAttribute('href');
      // head：卡片式链接（标题 + 一句说明）显示出来的第一行，路径里只写它
      const head =
        ((e as HTMLElement).innerText || '')
          .split('\n')
          .map((x) => x.trim())
          .find(Boolean) ?? '';
      out.push({ text: (e.textContent || '').replace(/\s+/g, ' ').trim(), head, href, tab: e.getAttribute('role') === 'tab' && !href });
    }
    return out;
  });
}

async function atGoal(page: Page, task: BriefTask): Promise<boolean> {
  if ((task.kind ?? 'create') === 'switch')
    return page
      .getByRole('radiogroup', { name: task.switch! })
      .filter({ visible: true })
      .first()
      .isVisible()
      .catch(() => false);
  return page
    .getByRole('button', { name: new RegExp(task.create!) })
    .filter({ visible: true })
    .first()
    .isVisible()
    .catch(() => false);
}

/** 找入口：从门户页起，按分数先后点，最多看 MAX_VISITS 页。返回找到时的候选（null 是找不到） */
export async function seek(page: Page, task: BriefTask, base: string): Promise<{ found: Candidate | null; visits: number }> {
  const seen = new Set<string>();
  let order = 0;
  const frontier: Candidate[] = [{ path: [], url: '/', tabs: [], score: 0, order: order++ }];
  let visits = 0;
  while (frontier.length && visits < MAX_VISITS) {
    const c = rank(frontier).shift()!;
    const key = `${c.url}#${c.tabs.join('/')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    visits += 1;
    if (!(await visit(page, c).catch(() => false))) continue;
    if (await atGoal(page, task)) return { found: c, visits };
    const here = new URL(page.url());
    for (const e of await candidates(page)) {
      if (!e.text || skipLink(e.text, e.href)) continue;
      let url = `${here.pathname}${here.search}`;
      let tabs = c.tabs;
      if (e.tab) tabs = [...c.tabs, e.text];
      else {
        const u = new URL(e.href!, here);
        if (u.origin !== new URL(base).origin) continue;
        url = `${u.pathname}${u.search}`;
        tabs = [];
      }
      if (seen.has(`${url}#${tabs.join('/')}`)) continue;
      frontier.push({ path: [...c.path, label(e.head || e.text)], url, tabs, score: scoreText(e.text, task.keywords), order: order++ });
    }
  }
  return { found: null, visits };
}

type Done = Pick<AgentResult, 'outcome' | 'detail'>;

/** 照描述填表、保存、看列表 */
async function create(page: Page, task: BriefTask, run: string): Promise<Done> {
  await page
    .getByRole('button', { name: new RegExp(task.create!) })
    .filter({ visible: true })
    .first()
    .click();
  const dialog = page.getByRole('dialog').filter({ visible: true }).last();
  const hasDialog = await dialog
    .waitFor({ timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  const box = hasDialog ? dialog : page.locator('main').first();
  const missing: string[] = [];
  for (const f of task.fields ?? []) {
    if (f.choose) {
      const el = box
        .getByRole('radio', { name: f.choose, exact: true })
        .or(box.getByRole('button', { name: f.choose, exact: true }))
        .or(box.getByText(f.choose, { exact: true }))
        .first();
      if (!(await el.count())) missing.push(`没有「${f.choose}」可选`);
      else await el.click();
      continue;
    }
    const el = box.getByLabel(new RegExp(f.label!)).filter({ visible: true }).first();
    if (!(await el.count())) {
      missing.push(`没有「${f.label}」这一项`);
      continue;
    }
    const kind = await el.evaluate((e) => `${e.tagName}/${(e as HTMLInputElement).type ?? ''}`);
    if (kind.startsWith('SELECT')) {
      const opts = (await el.locator('option').allInnerTexts()).map((o) => o.trim());
      const want = f.option === undefined ? null : new RegExp(fill(f.option, run));
      const pick = want ? opts.find((o) => want.test(o)) : opts.find((o) => o && !/^(请选择|选择|—|-)/.test(o));
      if (!pick) missing.push(`「${f.label}」下拉里没有「${f.option ?? '可选的项'}」`);
      else await el.selectOption({ label: pick });
    } else if (/\/(checkbox|radio)$/.test(kind)) await el.check();
    else await el.fill(fill(f.value ?? '', run));
  }
  if (missing.length) {
    await page.keyboard.press('Escape').catch(() => undefined);
    return { outcome: '表单缺项', detail: missing.join('；') };
  }
  await box
    .getByRole('button', { name: new RegExp(task.save ?? '^(保存|新增|新建|确定|创建|添加|提交)') })
    .filter({ visible: true })
    .last()
    .click();
  if (hasDialog) {
    const closed = await dialog
      .waitFor({ state: 'hidden', timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    if (!closed) {
      const why = (
        await box
          .getByRole('alert')
          .allInnerTexts()
          .catch(() => [] as string[])
      )
        .join(' ')
        .trim();
      await page.keyboard.press('Escape').catch(() => undefined);
      return { outcome: '保存不了', detail: why ? `提示：${why.slice(0, 120)}` : '弹窗没关，也没有说为什么' };
    }
  }
  const seen = await page
    .getByText(fill(task.expect!, run))
    .first()
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  return seen ? { outcome: '配好了' } : { outcome: '保存后看不到', detail: `保存了，列表里没看到「${task.expect}」` };
}

/** 开关类：选上那一项，刷新后再看还在不在（看是不是要另点保存） */
async function toggle(page: Page, task: BriefTask, at: Candidate): Promise<Done> {
  const group = () => page.getByRole('radiogroup', { name: task.switch! }).filter({ visible: true }).first();
  const opt = () => group().getByRole('radio', { name: task.option!, exact: true });
  if (!(await opt().count())) return { outcome: '表单缺项', detail: `「${task.switch}」里没有「${task.option}」` };
  if (
    (await opt().getAttribute('aria-checked')) !== 'true' &&
    !(await opt()
      .isChecked()
      .catch(() => false))
  ) {
    await opt().click();
    await settle(page);
  }
  await visit(page, at);
  const on =
    (await opt().getAttribute('aria-checked')) === 'true' ||
    (await opt()
      .isChecked()
      .catch(() => false));
  return on ? { outcome: '配好了' } : { outcome: '保存后看不到', detail: `点了「${task.option}」，刷新以后又回去了` };
}

/** 配一项：找入口 → 填表或拨开关。返回结果（耗时、截图由调用方补） */
export async function configure(page: Page, task: BriefTask, base: string, run: string): Promise<Omit<AgentResult, 'ms' | 'apiErrors' | 'title' | 'source' | 'id'>> {
  const { found, visits } = await seek(page, task, base);
  if (!found) return { outcome: '找不到入口', path: [], at: '', visits, detail: `从门户页起按「${task.keywords.join('、')}」找了 ${visits} 页`, findings: [] };
  const findings = visits > HARD_VISITS ? [`不好找：看了 ${visits} 页才找到`] : [];
  const done = (task.kind ?? 'create') === 'switch' ? await toggle(page, task, found) : await create(page, task, run);
  return { ...done, path: found.path, at: `${found.url}${found.tabs.length ? ` 页签 ${found.tabs.join(' > ')}` : ''}`, visits, findings };
}
