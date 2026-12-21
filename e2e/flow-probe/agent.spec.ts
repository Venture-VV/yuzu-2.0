// AI 配置员（进化线 E17，docs/EVOLUTION.md 第 19 节）浏览器那一半的防退化：不连应用、不要数据库，
// 用 page.route 端出几张合成的页面，直接调 configure() 看它的判定。只在门店电脑跑（只读，和尺寸无关）。
//   · 保存后接着弹出别的弹窗（「临时密码」）：账号已建出，不许报「弹窗没关」（2026-12-21 周跑 C05 的误报）；
//   · 同名的新建按钮表单不对（价格表的「新建房型」没有房价）：关掉接着找，到「客房」那一页配好（同日 C08）；
//   · 哪一页的表单都缺那一项：照旧报「表单缺项」，带第一张表单缺的项；
//   · 真保存不了（弹窗不关、有提示）：照旧报「保存不了」带提示。
import { expect, test, type Page } from '@playwright/test';
import type { BriefTask } from '../../scripts/config-agent.mjs';
import { configure } from './agent';

const PAGES: Record<string, string> = {
  '/': `<main><h1>门户</h1><a href="/staff">员工账号</a> <a href="/rooms">房间 房型与房价</a></main>`,
  // 保存：关掉表单、列表加一行，再弹「临时密码」（和后台「添加员工」一样）；名字写「坏」的保存不了、弹窗里出提示
  '/staff': `<main><h1>员工账号</h1><button id="add">添加员工</button><ul id="list"></ul></main>
    <script>
      document.getElementById('add').onclick = () => {
        const d = document.createElement('div');
        d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', '添加员工');
        d.innerHTML = '<label for="n">姓名</label><input id="n"><button id="save">保存</button>';
        document.body.append(d);
        d.querySelector('#save').onclick = () => {
          const name = d.querySelector('#n').value;
          if (name.startsWith('坏')) { d.insertAdjacentHTML('beforeend', '<p role="alert">手机号不能为空</p>'); return; }
          d.remove();
          document.getElementById('list').insertAdjacentHTML('beforeend', '<li>' + name + '</li>');
          const s = document.createElement('div');
          s.setAttribute('role', 'dialog'); s.setAttribute('aria-label', '临时密码');
          s.innerHTML = '<p>' + name + ' 的临时密码</p><p>yuzu-0000</p><button>我已告知</button>';
          document.body.append(s);
        };
      };
    </script>`,
  '/rooms': `<main><h1>房间</h1><button id="cat">新建房型</button><nav><a href="/rooms/hotel">客房 客房房型、房价与房间</a></nav></main>
    <script>
      document.getElementById('cat').onclick = () => {
        const d = document.createElement('div');
        d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', '新建房型');
        d.innerHTML = '<label for="c">房型名称</label><input id="c"><button>保存</button>';
        document.addEventListener('keydown', (e) => e.key === 'Escape' && d.remove(), { once: true });
        document.body.append(d);
      };
    </script>`,
  '/rooms/hotel': `<main><h1>客房</h1><button id="t">新建房型</button><ul id="list"></ul></main>
    <script>
      document.getElementById('t').onclick = () => {
        const d = document.createElement('div');
        d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', '新建房型');
        d.innerHTML = '<label for="h">房型名称</label><input id="h"><label for="p">每晚房价</label><input id="p"><button id="ok">保存</button>';
        document.body.append(d);
        d.querySelector('#ok').onclick = () => { document.getElementById('list').insertAdjacentHTML('beforeend', '<li>' + d.querySelector('#h').value + '</li>'); d.remove(); };
      };
    </script>`,
};

async function site(page: Page) {
  await page.route('**/*', (route) => {
    const html = PAGES[new URL(route.request().url()).pathname];
    return html ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="zh-CN"><body>${html}</body></html>` }) : route.fulfill({ status: 404, body: '' });
  });
}

const staff = (name: string): BriefTask => ({
  id: 'C05',
  title: '开账号',
  source: '合成',
  keywords: ['员工账号', '员工'],
  create: '添加员工',
  fields: [{ label: '^姓名', value: name }],
  expect: name,
});
const roomType = (fields: BriefTask['fields']): BriefTask => ({
  id: 'C08',
  title: '建客房房型',
  source: '合成',
  keywords: ['客房房型', '房价', '客房'],
  create: '^新建房型$',
  fields,
  expect: '标准间{RUN}',
});

test.describe('AI 配置员的判定（合成页面）', () => {
  test.beforeEach(() => test.skip(test.info().project.name !== '门店电脑', '只读、和尺寸无关，只在门店电脑跑'));

  test('保存后又弹出「临时密码」：算配好了，不报弹窗没关', async ({ page, baseURL }) => {
    await site(page);
    const r = await configure(page, staff('新同事1'), baseURL!, '1');
    expect(r).toMatchObject({ outcome: '配好了', path: ['员工账号'] });
  });

  test('真保存不了：照旧报保存不了，带弹窗里的提示', async ({ page, baseURL }) => {
    await site(page);
    const r = await configure(page, staff('坏名字'), baseURL!, '1');
    expect(r).toMatchObject({ outcome: '保存不了', detail: '提示：手机号不能为空' });
  });

  test('同名新建按钮的表单缺项：关掉接着找，到客房那一页配好', async ({ page, baseURL }) => {
    await site(page);
    const r = await configure(
      page,
      roomType([
        { label: '^房型名称', value: '标准间{RUN}' },
        { label: '^每晚房价', value: '388' },
      ]),
      baseURL!,
      '7',
    );
    expect(r).toMatchObject({ outcome: '配好了', at: '/rooms/hotel', path: ['房间 房型与房价', '客房 客房房型、房价与房间'] });
    expect(r.visits).toBe(3);
  });

  test('哪一页的表单都缺那一项：报表单缺项，带第一张表单缺的项', async ({ page, baseURL }) => {
    await site(page);
    const r = await configure(
      page,
      roomType([
        { label: '^房型名称', value: '标准间{RUN}' },
        { label: '^全天房价', value: '388' },
      ]),
      baseURL!,
      '7',
    );
    expect(r.outcome).toBe('表单缺项');
    expect(r.at).toBe('/rooms');
    expect(r.detail).toMatch(/^没有「\^全天房价」这一项；接着又找了 \d+ 页，没有合用的表单$/);
  });
});
