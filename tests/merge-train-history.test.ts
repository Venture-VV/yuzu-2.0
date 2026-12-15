import { describe, expect, it } from 'vitest';
import { fixture } from './merge-train-fixture';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as t from '../scripts/ci/merge-train.mjs';

describe('合并列车：编组、全量、到站', () => {
  it('一班最多带 maxBatch 个，剩下的下一班；插队的排最前', async () => {
    const f = fixture();
    f.ctx.cfg.maxBatch = 2;
    f.openPr(1, { 'src/a.js': 'export const a = 1;\n' });
    f.openPr(2, { 'src/b.js': 'export const b = 1;\n' });
    f.openPr(3, { 'src/c.js': 'export const c = 1;\n' }, { priority: true });
    await t.runTrain(f.ctx);
    expect(f.ctx.history.map((h) => [h.outcome, h.prs])).toEqual([
      ['landed', [3, 1]],
      ['landed', [2]],
    ]);
    expect(f.tags()).toEqual(['v1.2.3', 'v1.2.4', 'v1.2.5']);
    expect(f.prs.get(3)!.labels).toEqual([]);
  });

  it('变更记录碎片：到站时并进 CHANGELOG.md、写上这一班的版本号，碎片删掉；都在版本号提交里', async () => {
    const f = fixture();
    f.openPr(11, { 'src/a.js': 'export const a = 1;\n', 'changelog.d/11.md': '## 第一件\n\n- 甲\n' });
    f.openPr(12, { 'src/b.js': 'export const b = 1;\n', 'changelog.d/12.md': '## 第二件\n\n- 乙\n' });
    await t.runTrain(f.ctx);
    expect(f.show('CHANGELOG.md')).toBe('# 变更记录\n\n## v1.2.4 · 第二件\n\n- 乙\n\n## v1.2.4 · 第一件\n\n- 甲\n\n## v1.2.3 · 旧的一版\n\n- 以前的事');
    expect(f.has('changelog.d/11.md')).toBe(false);
    expect(f.has('changelog.d/12.md')).toBe(false);
    expect(f.mainLog()[0]).toBe('chore(release): v1.2.4 [skip ci]');
    expect(f.raw(f.remote, 'diff', '--name-only', 'refs/heads/main^', 'refs/heads/main').split('\n')).toEqual([
      'CHANGELOG.md',
      'changelog.d/11.md',
      'changelog.d/12.md',
      'package-lock.json',
      'package.json',
    ]);
  });

  it('直接合并的 PR 留下的碎片：并进来时写它实际发出去的那个版本，不写这一班的；还没发出去的跟这一班', async () => {
    const f = fixture();
    // #7 直接合并，机器人随后提交了 v1.2.4 的版本号并打标（release-tag.yml 干的事）：碎片留在 main 上，已经随 v1.2.4 发出去
    f.directCommit('changelog.d/7.md', '## 直接合并的那一件\n\n- 丁\n');
    f.raw(f.dev, 'fetch', '--quiet', 'origin');
    f.raw(f.dev, 'checkout', '--quiet', '--detach', 'origin/main');
    f.write(f.dev, 'package.json', f.pkg('1.2.4'));
    f.write(f.dev, 'package-lock.json', f.lock('1.2.4'));
    f.raw(f.dev, 'commit', '--quiet', '-am', 'chore(release): v1.2.4 [skip ci]');
    f.raw(f.dev, 'tag', '-a', 'v1.2.4', '-m', '柚子 yuzu v1.2.4');
    f.raw(f.dev, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main', 'v1.2.4');
    // #8 也是直接合并的，还没有哪个版本带着它
    f.directCommit('changelog.d/8.md', '## 还没发出去的那一件\n\n- 戊\n');
    // 这一班：#11 带着自己的碎片上车
    f.openPr(11, { 'src/a.js': 'export const a = 1;\n', 'changelog.d/11.md': '## 这一班的\n\n- 甲\n' });
    await t.runTrain(f.ctx);

    expect(f.ctx.history.map((h) => [h.outcome, h.tag])).toEqual([['landed', 'v1.2.5']]);
    expect(
      f
        .show('CHANGELOG.md')
        .split('\n')
        .filter((l) => l.startsWith('## ')),
    ).toEqual(['## v1.2.5 · 这一班的', '## v1.2.5 · 还没发出去的那一件', '## v1.2.4 · 直接合并的那一件', '## v1.2.3 · 旧的一版']);
    for (const name of ['7.md', '8.md', '11.md']) expect(f.has(`changelog.d/${name}`)).toBe(false);
    // 只认标签的树里有没有这个文件：没有碎片的一班不受影响
    expect(t.shippedVersions({ git: f.git, baseSha: f.remoteSha('v1.2.4^{commit}'), names: ['7.md', '8.md', 'nope.md'] })).toEqual({ '7.md': '1.2.4' });
  });

  it('试跑：只在本地编组，不推分支、不派发、不到站', async () => {
    const f = fixture();
    f.openPr(1, { 'src/a.js': 'export const a = 1;\n' });
    f.ctx.dryRun = true;
    await t.runTrain(f.ctx);
    expect(f.ctx.history.map((h) => h.outcome)).toEqual(['dry']);
    expect(f.ciRuns()).toEqual([]);
    expect(f.mainLog()[0]).toBe('v1.2.3');
    expect(f.branches()).toEqual(['claude/pr-1', 'main']);
    expect(f.git(['tag', '--list'])).toBe('v1.2.3');
  });

  it('列车自己出问题（派发不了 CI）：报错停下，不怪 PR——标签留着、列车的分支收掉、main 不动', async () => {
    const f = fixture();
    f.openPr(1, { 'src/a.js': 'export const a = 1;\n' });
    f.api.dispatch = () => {
      throw new Error('HTTP 403');
    };
    await expect(t.runTrain(f.ctx)).rejects.toThrow('HTTP 403');
    expect(f.prs.get(1)!.labels).toEqual([{ name: '上车' }]);
    expect(f.branches()).toEqual(['claude/pr-1', 'main']);
    expect(f.mainLog()[0]).toBe('v1.2.3');
  });

  it('到了时限：不再发新的一班，排队的留给下一趟', async () => {
    const f = fixture();
    f.openPr(1, { 'src/a.js': 'export const a = 1;\n' });
    f.ctx.deadline = 0;
    const result = await t.runTrain(f.ctx);
    expect(result.remaining).toBe(1);
    expect(f.ciRuns()).toEqual([]);
    expect(f.prs.get(1)!.labels).toEqual([{ name: '上车' }]);
  });
});
