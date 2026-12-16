// 生成员工小程序的图标（docs/STAFF_MP.md 第 4 节：1.5 像素细线、单色、不用表情）：
//   · 标签栏 src/assets/tab/<名字>(-on).png：81×81（微信要求本地 PNG、不超过 40KB），未选中 #5F574D、选中 #1C1A17（与 app.json 一致）；
//   · 入口与列表的图标 src/assets/icons/<名字>.png：96×96，墨色 #1C1A17。
// 图形默认取自 lucide（ISC 许可，许可文本在 assets-src/LUCIDE-LICENSE.txt），从仓库根目录装好的 lucide-react 里读矢量数据；
// 少量业务定制图标直接写在 CUSTOM_ICONS（同样遵循 24×24 网格、1.5px 圆角细线、墨色 #1C1A17），
// 用根目录装好的 Playwright 带的 Chromium 渲染。改了图标在仓库根目录执行：node staff-miniprogram/scripts/render-icons.mjs

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const src = join(here, '..', 'src', 'assets');

let chromium;
try {
  ({ chromium } = await import('@playwright/test'));
} catch {
  ({ chromium } = await import('playwright'));
}

/** lucide 的图形（读 lucide-react 的图标模块里的 __iconData，不执行它） */
function lucide(name) {
  const code = readFileSync(join(root, 'node_modules', 'lucide-react', 'dist', 'esm', 'icons', `${name}.mjs`), 'utf8');
  const m = /const __iconData = (\{[\s\S]*?\n\});/.exec(code);
  if (!m) throw new Error(`lucide 图标 ${name} 读不出来`);
  const data = Function(`"use strict"; return (${m[1]});`)();
  return data.node
    .map(
      ([tag, attrs]) =>
        `<${tag} ${Object.entries(attrs)
          .filter(([k]) => k !== 'key')
          .map(([k, v]) => `${k}="${v}"`)
          .join(' ')}/>`,
    )
    .join('');
}

const TABS = { today: 'sun', messages: 'message-circle', learn: 'book-open', workbench: 'layout-grid', me: 'user-round' };
const ICONS = {
  back: 'chevron-left',
  home: 'house',
  chevron: 'chevron-right',
  search: 'search',
  bell: 'bell',
  folder: 'folder',
  doc: 'file-text',
  image: 'image',
  video: 'clapperboard',
  audio: 'headphones',
  punch: 'fingerprint-pattern',
  schedule: 'calendar-days',
  scheduleManage: 'calendar-cog',
  scheduleGrants: 'key-round',
  attendance: 'list-checks',
  leave: 'calendar-off',
  face: 'scan-face',
  approvals: 'stamp',
  gov: 'landmark',
  canteen: 'utensils',
  feedback: 'message-square-heart',
  menuEdit: 'chef-hat',
  mailbox: 'mailbox',
  scan: 'scan-line',
  patrol: 'shield-check',
  patrolLog: 'clipboard-list',
  payslips: 'receipt',
  directory: 'contact-round',
  announcements: 'megaphone',
  knowledge: 'book-open-text',
  academy: 'graduation-cap',
  dailySensitive: 'shield-alert',
  techMobile: 'custom:techMobile',
  csReviews: 'custom:csReviews',
};

/** 业务定制细线矢量（24×24 网格，1.5px 圆端圆角，与 lucide 风格一致；店主 2026-12-16 敲定 B2 技师专属机、A2 公示警示栏） */
const CUSTOM_ICONS = {
  // B2「技师专属机」：稳重智能手机外框 + 居中技师半身轮廓 + 底部指示条
  techMobile:
    '<rect x="4.5" y="2.2" width="15" height="19.6" rx="2.4"/>' +
    '<circle cx="12" cy="8.0" r="2.15"/>' +
    '<path d="M8.1 15.8c0-1.95 1.75-3.1 3.9-3.1s3.9 1.15 3.9 3.1"/>' +
    '<path d="M10.2 18.9h3.6"/>',
  // A2「公示警示栏」：带顶栏与公示条目的展板 + 右下角破框圆形警示徽章
  csReviews:
    '<path d="M10.2 19.5H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4.8"/>' +
    '<path d="M3 7.5h16"/>' +
    '<path d="M6.2 11.5h5"/>' +
    '<path d="M6.2 15h3.5"/>' +
    '<circle cx="17" cy="16.8" r="4.6"/>' +
    '<path d="M17 14.7v2"/>' +
    '<path d="M17 18.9h.01"/>',
};

function iconBody(spec) {
  if (spec.startsWith('custom:')) {
    const key = spec.slice('custom:'.length);
    if (!CUSTOM_ICONS[key]) throw new Error(`定制图标 ${key} 未定义`);
    return CUSTOM_ICONS[key];
  }
  return lucide(spec);
}

const browser = await chromium.launch();
async function render(size, body, color, file) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.locator('svg').screenshot({ path: file, omitBackground: true });
  await page.close();
  console.log('写入', file);
}

mkdirSync(join(src, 'tab'), { recursive: true });
mkdirSync(join(src, 'icons'), { recursive: true });
for (const [name, icon] of Object.entries(TABS)) {
  await render(81, lucide(icon), '#5F574D', join(src, 'tab', `${name}.png`));
  await render(81, lucide(icon), '#1C1A17', join(src, 'tab', `${name}-on.png`));
}
for (const [name, icon] of Object.entries(ICONS)) await render(96, iconBody(icon), '#1C1A17', join(src, 'icons', `${name}.png`));
await browser.close();
