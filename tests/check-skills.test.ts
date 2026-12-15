// skill 体检（scripts/check-skills.mjs，docs/SKILLS.md）：硬条件认得出坏的、放得过好的；软指标报得出过期与重叠。不要数据库。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { test } from './steps';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as skillsCheck from '../scripts/check-skills.mjs';

type Report = { dir: string; kind: string; autoInvoke: boolean; lines: number; warnings: string[] }[];
type Changed = { path: string; deletions?: number; status?: string };
type Touched = { skill: string; path: string; files: string[] };
type History = (path: string) => { since: number | string | null; isNew?: boolean; changedAfter: (file: string, since: number | string) => number };
const {
  escapeRegExp,
  parseFrontmatter,
  repoPaths,
  npmScripts,
  skillNames,
  skillDirs,
  vendoredSkillDirs,
  similarity,
  skillProblems,
  skillReport,
  machineScore,
  gitHistory,
  skillsTouchedBy,
  renderTouched,
  usageCounts,
  withoutComments,
  SKILL_LINES_SOFT_MAX,
  PROJECT_SKILLS_MAX,
} = skillsCheck as {
  gitHistory: (opts: { cwd: string; mainRef?: string }) => History;
  escapeRegExp: (text: string) => string;
  parseFrontmatter: (text: string) => { fields: Record<string, string>; bodyStart: number } | null;
  repoPaths: (text: string) => string[];
  npmScripts: (text: string) => string[];
  skillNames: (text: string) => string[];
  skillDirs: (files: string[]) => string[];
  vendoredSkillDirs: (files: string[]) => string[];
  similarity: (a: string, b: string) => number;
  skillProblems: (files: string[], read: (p: string) => string | null, pkgScripts: string[]) => string[];
  skillReport: (files: string[], read: (p: string) => string | null, opts?: { history?: History | null }) => Report;
  machineScore: (hardCount: number, warningCount: number) => number;
  skillsTouchedBy: (changed: Changed[], files: string[], read: (p: string) => string | null) => Touched[];
  renderTouched: (list: Touched[], opts?: { markdown?: boolean }) => string;
  usageCounts: (prs: { number: number; body: string | null }[], names: string[]) => Record<string, { declared: number[]; mentioned: number[] }>;
  withoutComments: (text: string) => string;
  SKILL_LINES_SOFT_MAX: number;
  PROJECT_SKILLS_MAX: number;
};

const DEMO_DESC = '柚子 yuzu 演示用的项目 skill：往独立演示库里写演示数据、核对固定预期之前用，照着它选命令与数据集。不用于门店试用库与正式库，也不用于写功能。';
const PROJECT = ['---', 'name: yuzu-demo', `description: ${DEMO_DESC}`, '---', '', '# 演示', '', '规则在 `docs/DEMO.md`，跑 `npm run check:docs`；交 PR 用 `yuzu-demo`。'].join('\n');
const VENDORED = [
  '---',
  'name: upstream',
  'description: "Upstream skill for building things that feel right: use it when asked to polish an interface or review its details."',
  'disable-model-invocation: true',
  '---',
  '',
  '# Upstream',
  '',
  'See [missing](../other/SKILL.md).',
].join('\n');

/** 一个刚好能过硬条件的小仓库 */
function repo(overrides: Record<string, string | null> = {}) {
  const base: Record<string, string> = {
    'docs/SKILLS.md': '## 2. 名册\n| 动作 | `yuzu-demo` | 使用时机 |\n| 外部 | `upstream` | 参考 |\n\n## 3. 硬条件',
    'docs/DEMO.md': '# 演示\n',
    '.claude/skills/yuzu-demo/SKILL.md': PROJECT,
    '.claude/skills/upstream/SKILL.md': VENDORED,
    '.claude/skills/upstream/SOURCE.md': '# 来源\n\n- 提交：0123456789abcdef0123456789abcdef01234567\n',
    '.claude/skills/upstream/LICENSE': 'MIT\n',
  };
  const files: Record<string, string | null> = { ...base, ...overrides };
  const list = Object.keys(files).filter((f) => files[f] !== null);
  return { list, read: (p: string) => files[p] ?? null };
}
const problemsOf = (overrides: Record<string, string | null> = {}, scripts = ['check:docs']) => {
  const r = repo(overrides);
  return skillProblems(r.list, r.read, scripts);
};

describe('skill 体检 · 解析', () => {
  it('frontmatter：顶格的键值读出来，引号去掉，缩进的子项跳过；没有 frontmatter 返回 null', () => {
    const fm = parseFrontmatter('---\nname: a\ndescription: "说 \\"好\\""\nmetadata:\n  x: 1\ndisable-model-invocation: true\n---\n正文');
    expect(fm?.fields).toEqual({ name: 'a', description: '说 "好"', metadata: '', 'disable-model-invocation': 'true' });
    expect(fm?.bodyStart).toBe(7);
    expect(parseFrontmatter('# 没有')).toBeNull();
    expect(parseFrontmatter('---\nname: a\n')).toBeNull();
  });

  it('仓库路径：反引号里、句子里的都认；网址里的、模板与通配不算；末尾的斜杠与句点去掉', () => {
    const text = [
      '规则在 `docs/REVIEW.md`（第 3 节），脚本 scripts/merge-pr.mjs，目录 `src/server/modules/mp/`。',
      '发版记录 `docs/releases/pr-<PR 号>.md`、`docs/HANDOFF_*.md`、`tests/{target}.test.ts`。',
      '链接 https://github.com/o/r/blob/main/docs/X.md 不算；句末 docs/END.md.',
    ].join('\n');
    expect(repoPaths(text)).toEqual(['docs/END.md', 'docs/REVIEW.md', 'scripts/merge-pr.mjs', 'src/server/modules/mp']);
  });

  test('表达式转义、路径归属与内容相似度', async ({ step }) => {
    await step('拼正则时特殊字符（含反斜杠）都当普通字符', () => {
      const raw = 'a.b\\c*d(e)[f]{g}|h^i$j+k?';
      expect(new RegExp(`^${escapeRegExp(raw)}$`).test(raw)).toBe(true);
      expect(new RegExp(`^${escapeRegExp('changelog.d/')}$`).test('changelogXd/')).toBe(false);
    });
    await step('npm 命令与 skill 名', () => {
      expect(npmScripts('先 `npm run lint && npm run check:gov -- --update`，再 npm run verify；`npm run check:*` 这类通配不算。')).toEqual(['check:gov', 'lint', 'verify']);
      expect(skillNames('照 `yuzu-review` 做，`yuzu-ui` 也行；yuzu-x 不带反引号不算')).toEqual(['yuzu-review', 'yuzu-ui']);
    });
    await step('skill 目录与第三方副本目录从文件清单推（带 SOURCE.md 的是第三方）', () => {
      const { list } = repo();
      expect(skillDirs(list)).toEqual(['upstream', 'yuzu-demo']);
      expect(vendoredSkillDirs(list)).toEqual(['upstream']);
    });
    await step('相似度：一样的是 1，毫不相干的是 0', () => {
      expect(similarity('写或改页面之前用', '写或改页面之前用')).toBe(1);
      expect(similarity('写或改页面之前用', 'database migration only')).toBe(0);
    });
  });
});

test('skill 体检 · 硬条件', async ({ step }) => {
  await step('技能名册与检出精确对应。删除、漏登、重复或把历史段落算进来都不能通过', () => {
    const registry = 'docs/SKILLS.md';
    const entry = '| 动作 | `yuzu-demo` | 条件 |\n';
    const head = '## 2. 名册\n';
    const other = '| 外部 | `upstream` | 参考 |\n';
    expect(problemsOf({ [registry]: null }).join()).toContain('名册');
    expect(problemsOf({ [registry]: head + entry + '## 3. 历史\n' + other }).join()).toContain('未登记 upstream');
    expect(problemsOf({ [registry]: head + entry + entry + other }).join()).toContain('重复登记 yuzu-demo');
    expect(problemsOf({ [registry]: head + entry + other + '| 旧 | `stale` | 参考 |' }).join()).toContain('目录不存在 stale');
    expect(problemsOf({ [registry]: head + entry + other + '## 3. 历史\n' + entry })).toEqual([]);
  });
  await step('项目 skill 的个数封顶：到上限还过，多一个就不过；第三方副本不算在里面', () => {
    const extra = (n: number) => {
      const o: Record<string, string> = {};
      const rows = ['## 2. 名册', '| 动作 | `yuzu-demo` | 使用时机 |', '| 外部 | `upstream` | 参考 |'];
      for (let i = 1; i <= n; i++) {
        o[`.claude/skills/yuzu-x${i}/SKILL.md`] = PROJECT.replace('name: yuzu-demo', `name: yuzu-x${i}`);
        rows.push(`| 动作 | \`yuzu-x${i}\` | 使用时机 |`);
      }
      o['docs/SKILLS.md'] = `${rows.join('\n')}\n\n## 3. 硬条件`;
      return o;
    };
    expect(problemsOf(extra(PROJECT_SKILLS_MAX - 1))).toEqual([]);
    const over = problemsOf(extra(PROJECT_SKILLS_MAX));
    expect(over).toHaveLength(1);
    expect(over[0]).toContain(`超过上限 ${PROJECT_SKILLS_MAX}`);
  });
  await step('小仓库整套通过；第三方副本里指向上游没收的文件不查', () => expect(problemsOf()).toEqual([]));

  await step('没有 SKILL.md、没有 frontmatter、name 与目录名不一样、缺 description、description 太长，都报出来', () => {
    expect(problemsOf({ '.claude/skills/yuzu-x/notes.md': '# x' })[0]).toContain('没有 SKILL.md');
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': '# 没有 frontmatter' })[0]).toContain('没有 frontmatter');
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': PROJECT.replace('name: yuzu-demo', 'name: yuzu-other') })[0]).toContain('和目录名「yuzu-demo」不一样');
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': PROJECT.replace(/description: .*/, 'description:') })[0]).toContain('缺 description');
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': PROJECT.replace(/description: .*/, `description: 不用于${'字'.repeat(1030)}`) })[0]).toContain('超过 1024');
  });
  await step('来历不清的（不叫 yuzu-*、又没有 SOURCE.md）不许放进来', () => {
    const p = problemsOf({ '.claude/skills/random/SKILL.md': '---\nname: random\ndescription: something\n---\n' });
    expect(p).toHaveLength(2);
    expect(p[0]).toContain('来历不清');
    expect(p[1]).toContain('名册未登记 random');
  });
  await step('第三方副本：缺许可文件、会自动触发，都报出来', () => {
    expect(problemsOf({ '.claude/skills/upstream/LICENSE': null })[0]).toContain('缺许可文件');
    expect(problemsOf({ '.claude/skills/upstream/LICENSE': null, '.claude/skills/upstream/LICENSE.md': 'MIT' })).toEqual([]);
    expect(problemsOf({ '.claude/skills/upstream/SKILL.md': VENDORED.replace('disable-model-invocation: true\n', '') })[0]).toContain('disable-model-invocation: true');
  });
  await step('项目 skill：description 没写「不用于」、写到的路径 / npm 命令 / skill 名不存在，都报出来', () => {
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': PROJECT.replace('不用于门店试用库与正式库，也不用于写功能。', '') })[0]).toContain('不用于');
    expect(problemsOf({ 'docs/DEMO.md': null })[0]).toContain('「docs/DEMO.md」在仓库里找不到');
    expect(problemsOf({}, [])[0]).toContain('npm run check:docs');
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': `${PROJECT}\n再用 \`yuzu-gone\`。` })[0]).toContain('skill「yuzu-gone」不存在');
  });
  await step('项目 skill 写的是某个 skill 目录里的相对路径（比如 scripts/search.py），在那个目录里找得到也算', () => {
    const body = `${PROJECT}\n检索用 \`scripts/search.py\`。`;
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': body })[0]).toContain('scripts/search.py');
    expect(problemsOf({ '.claude/skills/yuzu-demo/SKILL.md': body, '.claude/skills/upstream/scripts/search.py': 'print(1)' })).toEqual([]);
  });
});

test('skill 体检 · 软指标', async ({ step }) => {
  const reportOf = (overrides: Record<string, string | null> = {}, history: History | null = null) => {
    const r = repo(overrides);
    return skillReport(r.list, r.read, { history });
  };
  const of = (report: Report, dir: string) => report.find((s) => s.dir === dir)!;

  await step('好的小仓库没有软指标；第三方副本标「只在点名时用」', () => {
    const r = reportOf();
    expect(of(r, 'yuzu-demo')).toMatchObject({ kind: 'project', autoInvoke: true, warnings: [] });
    expect(of(r, 'upstream')).toMatchObject({ kind: 'vendored', autoInvoke: false, warnings: [] });
  });
  await step('太长、description 太短、写到退役的说法，都报 ！', () => {
    const long = `${PROJECT}\n${'行\n'.repeat(SKILL_LINES_SOFT_MAX)}`;
    expect(of(reportOf({ '.claude/skills/yuzu-demo/SKILL.md': long }), 'yuzu-demo').warnings[0]).toContain(`超过 ${SKILL_LINES_SOFT_MAX}`);
    const short = PROJECT.replace(/description: .*/, 'description: 短。不用于别的。');
    expect(of(reportOf({ '.claude/skills/yuzu-demo/SKILL.md': short }), 'yuzu-demo').warnings[0]).toContain('description 只有');
    const retired = `${PROJECT}\n收到 Codex 审查意见后发 \`@codex review\`。`;
    const w = of(reportOf({ '.claude/skills/yuzu-demo/SKILL.md': retired }), 'yuzu-demo').warnings;
    expect(w.some((x) => x.includes('Codex 审查') && x.includes('第 9 行'))).toBe(true);
    expect(w.some((x) => x.includes('@codex review'))).toBe(true);
  });
  await step('两个会自动触发的 skill 触发描述几乎一样：报重叠；只在点名时用的不算', () => {
    const twin = PROJECT.replace('name: yuzu-demo', 'name: yuzu-twin');
    const r = reportOf({ '.claude/skills/yuzu-twin/SKILL.md': twin });
    expect(of(r, 'yuzu-demo').warnings[0]).toContain('和「yuzu-twin」重叠');
    const vendoredTwin = VENDORED.replace(/description: .*/, `description: ${DEMO_DESC}`);
    expect(of(reportOf({ '.claude/skills/upstream/SKILL.md': vendoredTwin }), 'yuzu-demo').warnings).toEqual([]);
  });
  await step('引用的写做法的文件在 skill 之后又改过：报出来与次数；一直在追加的大文件不算；浅克隆读不到时间的说明白', () => {
    const body = `${PROJECT}\n另见 \`docs/PENDING_DECISIONS.md\`、\`src/x.ts\`。`;
    const files = { '.claude/skills/yuzu-demo/SKILL.md': body, 'docs/PENDING_DECISIONS.md': '# 待定\n', 'src/x.ts': '' };
    const history: History = () => ({ since: 100, changedAfter: (file) => (file === 'docs/DEMO.md' ? 2 : 50) });
    const w = of(reportOf(files, history), 'yuzu-demo').warnings;
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('docs/DEMO.md（2 次）');
    expect(w[0]).not.toContain('PENDING_DECISIONS');
    expect(w[0]).not.toContain('src/x.ts');
    const shallow = of(
      reportOf(files, () => ({ since: null, changedAfter: () => 0 })),
      'yuzu-demo',
    ).warnings;
    expect(shallow[0]).toContain('浅克隆');
    expect(
      of(
        reportOf(files, () => ({ since: null, isNew: true, changedAfter: () => 9 })),
        'yuzu-demo',
      ).warnings,
    ).toEqual([]);
  });
  await step('机器分：硬条件有一条没过就是 0；否则每条软指标扣 10，扣到 0 为止', () => {
    expect(machineScore(0, 0)).toBe(100);
    expect(machineScore(0, 3)).toBe(70);
    expect(machineScore(0, 12)).toBe(0);
    expect(machineScore(1, 0)).toBe(0);
  });
  await step('第三方副本的 SOURCE.md 没记完整提交号：报 ！', () =>
    expect(of(reportOf({ '.claude/skills/upstream/SOURCE.md': '# 来源\n\n- 提交：abc123\n' }), 'upstream').warnings[0]).toContain('完整提交号'),
  );
});

describe('gitHistory：「引用的文件又改过」按合并到 main 的先后算', () => {
  it('同一个 PR 里先改 skill、后改引用文件不算；之后另一次合并改了才算；没合进的分支当一个 PR', () => {
    const dir = mkdtempSync(join(tmpdir(), 'skills-history-'));
    const g = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const put = (file: string, text: string) => {
      mkdirSync(join(dir, file, '..'), { recursive: true });
      writeFileSync(join(dir, file), text);
    };
    const commit = (msg: string) => {
      g('add', '-A');
      g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', msg);
    };
    const merge = (branch: string) => g('-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '-m', `merge ${branch}`, branch);
    const SKILL = '.claude/skills/yuzu-demo/SKILL.md';
    const DOC = 'docs/DEMO.md';
    try {
      g('init', '-q', '-b', 'main');
      put(SKILL, 'v1');
      put(DOC, 'v1');
      commit('init');
      // PR 1：先改 skill，再改它引用的文档（两个提交），合并
      g('checkout', '-q', '-b', 'pr1');
      put(SKILL, 'v2');
      commit('skill');
      put(DOC, 'v2');
      commit('doc');
      g('checkout', '-q', 'main');
      merge('pr1');
      let h = gitHistory({ cwd: dir, mainRef: 'main' })(SKILL);
      expect(h.isNew).toBe(false);
      expect(h.changedAfter(DOC, h.since as string)).toBe(0);
      // PR 2：只改文档，合并 → 1 次
      g('checkout', '-q', '-b', 'pr2');
      put(DOC, 'v3');
      commit('doc again');
      put(DOC, 'v4');
      commit('doc once more');
      g('checkout', '-q', 'main');
      merge('pr2');
      h = gitHistory({ cwd: dir, mainRef: 'main' })(SKILL);
      expect(h.changedAfter(DOC, h.since as string)).toBe(1);
      // 没合进的分支：改文档的两个提交算 1 次；分支里改了 skill 就当这次正在改它，不报
      g('checkout', '-q', '-b', 'pr3');
      put(DOC, 'v5');
      commit('pending doc');
      put(DOC, 'v6');
      commit('pending doc 2');
      h = gitHistory({ cwd: dir, mainRef: 'main' })(SKILL);
      expect(h.changedAfter(DOC, h.since as string)).toBe(2);
      put(SKILL, 'v3');
      commit('pending skill');
      h = gitHistory({ cwd: dir, mainRef: 'main' })(SKILL);
      expect(h.isNew).toBe(true);
      // 没有 mainRef（CI 的合并提交）：退回只看 HEAD 的第一父链
      h = gitHistory({ cwd: dir, mainRef: 'no-such-ref' })(SKILL);
      expect(h.isNew).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test('改到就提醒：这次改动改写了哪个 skill 依据的文件', async ({ step }) => {
  const touchedOf = (changed: Changed[], overrides: Record<string, string | null> = {}) => {
    const r = repo(overrides);
    return skillsTouchedBy(changed, r.list, r.read);
  };

  await step('依据的文件改写或删了内容、skill 没跟着动：提醒；只追加的不提醒', () => {
    expect(touchedOf([{ path: 'docs/DEMO.md', deletions: 3 }])).toEqual([{ skill: 'yuzu-demo', path: '.claude/skills/yuzu-demo/SKILL.md', files: ['docs/DEMO.md'] }]);
    expect(touchedOf([{ path: 'docs/DEMO.md', deletions: 0 }])).toEqual([]);
    // 没给删了几行的（算不出来）当改写
    expect(touchedOf([{ path: 'docs/DEMO.md' }])).toHaveLength(1);
  });
  await step('这次连 skill 一起改了、改的是别的文件、改的是一直在追加的大文件：都不提醒', () => {
    expect(
      touchedOf([
        { path: 'docs/DEMO.md', deletions: 3 },
        { path: '.claude/skills/yuzu-demo/SKILL.md', deletions: 1 },
      ]),
    ).toEqual([]);
    expect(touchedOf([{ path: 'docs/OTHER.md', deletions: 9 }], { 'docs/OTHER.md': '# 别的\n' })).toEqual([]);
    const growing = PROJECT.replace('`docs/DEMO.md`', '`docs/PENDING_DECISIONS.md`');
    expect(touchedOf([{ path: 'docs/PENDING_DECISIONS.md', deletions: 9 }], { '.claude/skills/yuzu-demo/SKILL.md': growing, 'docs/PENDING_DECISIONS.md': '# 待定\n' })).toEqual([]);
  });
  await step('依据的文件整个删了（已经不在文件清单里）照样提醒；第三方副本不管', () => {
    expect(touchedOf([{ path: 'docs/DEMO.md', status: 'removed', deletions: 2 }], { 'docs/DEMO.md': null })).toEqual([
      { skill: 'yuzu-demo', path: '.claude/skills/yuzu-demo/SKILL.md', files: ['docs/DEMO.md'] },
    ]);
    expect(touchedOf([{ path: '.claude/skills/upstream/SOURCE.md', deletions: 2 }])).toEqual([]);
  });
  await step('提醒的文字：写清哪个 skill、哪个文件、怎么办；没有命中是空串', () => {
    const list = touchedOf([{ path: 'docs/DEMO.md', deletions: 3 }]);
    const md = renderTouched(list, { markdown: true });
    expect(md).toContain('`yuzu-demo`');
    expect(md).toContain('`docs/DEMO.md`');
    expect(md).toContain('只提醒，不拦');
    expect(renderTouched(list)).toContain('skill 已核对，不用改');
    expect(renderTouched([])).toBe('');
  });
});

test('用没用：从合并了的 PR 说明里数', async ({ step }) => {
  await step('写进「用到的 skill」那一行的算用了；别处提到的另算；模板的注释、名字只是前缀的不算', () => {
    const prs = [
      { number: 1, body: '## 测试\n用到的 skill：yuzu-demo、yuzu-other\n' },
      { number: 2, body: '照 `yuzu-demo` 的第 3 节核对了。\n用到的 skill: 无' },
      { number: 3, body: '<!-- 用到的 skill：照哪几个 yuzu-demo 做的写上 -->\n用到的skill：yuzu-demo-extra' },
      { number: 4, body: null },
    ];
    const c = usageCounts(prs, ['yuzu-demo', 'yuzu-other', 'yuzu-unused']);
    expect(c['yuzu-demo']).toEqual({ declared: [1], mentioned: [2] });
    expect(c['yuzu-other']).toEqual({ declared: [1], mentioned: [] });
    expect(c['yuzu-unused']).toEqual({ declared: [], mentioned: [] });
  });
  await step('注释去干净：几段都去、没收尾的一直去到末尾、去完不再留下注释里的字', () => {
    expect(withoutComments('前<!-- 一 -->中<!-- 二\n三 -->后')).toBe('前中后');
    expect(withoutComments('正文\n<!-- 没收尾 yuzu-demo')).toBe('正文\n');
    expect(withoutComments('没有注释 -->')).toBe('没有注释 -->');
    const c = usageCounts([{ number: 5, body: '正文\n<!-- 用到的 skill：yuzu-demo\n还没收尾' }], ['yuzu-demo']);
    expect(c['yuzu-demo']).toEqual({ declared: [], mentioned: [] });
  });
});
