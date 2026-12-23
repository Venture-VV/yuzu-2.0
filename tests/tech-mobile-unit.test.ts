// 技师手机端纯逻辑与权限配置单元测试（不需要数据库）：
//   · 设置归一化（normalizeTechMobileSettings）与设备标识脱敏（maskDeviceKey）
//   · 4 项新权限（techMobile.use / techMobile.commission / techMobile.manage / techMobile.deviceApprove）的列归属与默认岗位分配
//   · WCP 应用工作台入口与权限检查（ADMIN_SECTIONS.techMobile / ADMIN_SECTIONS.apps）

import { expect } from 'vitest';
import { test } from './steps';
import { ADMIN_GROUPS, ADMIN_SECTIONS, adminSectionOfPath, boardOfSection } from '../src/shared/admin';
import { ALL_PERMISSIONS, PERMISSION_GROUPS, PERMISSION_LABELS } from '../src/shared/permissions';
import { PERMISSION_COLUMN, positionDefaults } from '../src/shared/positions';
import { DEFAULT_TECH_MOBILE_SETTINGS, maskDeviceKey, normalizeTechMobileSettings } from '../src/shared/tech-mobile';
import { maskTag } from '../src/shared/room-terminal';
import { maskWaitingTagInSummary } from '../src/server/modules/tech-mobile/service';

test('技师手机端配置与工具函数', async ({ step }) => {
  await step('normalizeTechMobileSettings 缺省回落默认值并忽略非法字段类型', () => {
    expect(normalizeTechMobileSettings(null)).toEqual(DEFAULT_TECH_MOBILE_SETTINGS);
    expect(normalizeTechMobileSettings(undefined)).toEqual(DEFAULT_TECH_MOBILE_SETTINGS);
    expect(
      normalizeTechMobileSettings({
        enabled: false,
        strictDeviceBind: false,
        showCommission: 'yes',
        allowDecline: false,
      }),
    ).toEqual({
      ...DEFAULT_TECH_MOBILE_SETTINGS,
      enabled: false,
      strictDeviceBind: false,
      showCommission: true,
      allowDecline: false,
    });
  });
  await step('maskDeviceKey 对短串、空串和长设备码正确脱敏', () => {
    expect(maskDeviceKey('')).toBe('');
    expect(maskDeviceKey('   ')).toBe('');
    expect(maskDeviceKey('12345678')).toBe('12***78');
    expect(maskDeviceKey('tm-device-abcdef123456')).toBe('tm-d…3456');
  });
});

test('技师手机端权限与部门岗位默认分配', async ({ step }) => {
  const four = ['techMobile.use', 'techMobile.commission', 'techMobile.manage', 'techMobile.deviceApprove'] as const;

  await step('4 项权限均已注册中文名称、分组与权限列', () => {
    for (const p of four) {
      expect(ALL_PERMISSIONS).toContain(p);
      expect(PERMISSION_LABELS[p]).toBeTruthy();
      expect(PERMISSION_COLUMN[p]).toBeTruthy();
    }
    expect(PERMISSION_COLUMN['techMobile.use']).toBe('own');
    expect(PERMISSION_COLUMN['techMobile.commission']).toBe('own');
    expect(PERMISSION_COLUMN['techMobile.manage']).toBe('dept');
    expect(PERMISSION_COLUMN['techMobile.deviceApprove']).toBe('approve');
    const wbGroup = PERMISSION_GROUPS.find((g) => g.title === '员工工作台');
    expect(wbGroup).toBeTruthy();
    for (const p of four) expect(wbGroup!.items).toContain(p);
  });
  await step('保健部员工含使用与看提成；保健部负责人与总经办含四项；人力行政负责人含换机审批；其他部门默认不含', () => {
    const wellnessStaff = positionDefaults('wellness.staff', ALL_PERMISSIONS);
    expect(wellnessStaff).toContain('techMobile.use');
    expect(wellnessStaff).toContain('techMobile.commission');
    expect(wellnessStaff).not.toContain('techMobile.manage');
    expect(wellnessStaff).not.toContain('techMobile.deviceApprove');

    for (const pos of ['wellness.lead', 'gmo', 'president', 'tech.lead', 'tech.staff'] as const) {
      const perms = positionDefaults(pos, ALL_PERMISSIONS);
      for (const p of four) expect(perms, `${pos} ${p}`).toContain(p);
    }

    const hrLead = positionDefaults('hr.lead', ALL_PERMISSIONS);
    expect(hrLead).toContain('techMobile.deviceApprove');
    expect(hrLead).not.toContain('techMobile.manage');

    const frontStaff = positionDefaults('front.staff', ALL_PERMISSIONS);
    for (const p of four) expect(frontStaff).not.toContain(p);
  });
  await step('WCP 应用工作台已挂载技师手机端分区', () => {
    expect(ADMIN_SECTIONS.techMobile).toMatchObject({
      path: '/admin/tech-mobile',
      label: '技师手机端',
      perms: ['techMobile.manage', 'techMobile.deviceApprove'],
    });
    expect(ADMIN_SECTIONS.apps.perms).toContain('techMobile.manage');
    expect(ADMIN_SECTIONS.apps.perms).toContain('techMobile.deviceApprove');
    expect(ADMIN_GROUPS.find((g) => g.key === 'apps')!.items).toContain('techMobile');
    expect(boardOfSection('techMobile')).toBe('wcp');
    expect(adminSectionOfPath('/admin/tech-mobile')).toBe('techMobile');
  });
});

test('待上钟同步流水手牌脱敏（防未到岗照抄起钟，PR #937 审查 P1）', async ({ step }) => {
  const waitingByRef = new Map<string, string>([
    ['ZD202612220001', 'T001'],
    ['ZD-42', 'A8067'],
  ]);
  const waitingTags = ['A8067', 'T001'];

  await step('按 refNo（sessionNo 或 ZD-<id>）精确替换待上钟钟单的完整手牌号', () => {
    const s1 = maskWaitingTagInSummary('派单待接钟：S311 · 舒缓推拿 × 1（点钟 · 手牌 T001），请 5 分钟内在手机端接钟', {
      refNo: 'ZD202612220001',
      kind: 'dispatch',
      waitingByRef,
      waitingTags,
    });
    expect(s1).not.toContain('T001');
    expect(s1).toContain(`手牌 ${maskTag('T001')}`);

    const s2 = maskWaitingTagInSummary('钟房派单：手牌 A8067 推拿', {
      refNo: 'ZD-42',
      kind: 'dispatch',
      waitingByRef,
      waitingTags,
    });
    expect(s2).not.toContain('A8067');
    expect(s2).toContain(`手牌 ${maskTag('A8067')}`);
  });

  await step('历史 dispatch 流水缺少或截断 refNo 时，仍按当前待上钟手牌兜底脱敏', () => {
    const legacy = maskWaitingTagInSummary('起钟超时（S311 · 手牌 T001 · 舒缓推拿）', {
      refNo: '',
      kind: 'dispatch',
      waitingByRef,
      waitingTags,
    });
    expect(legacy).not.toContain('T001');
    expect(legacy).toContain(`手牌 ${maskTag('T001')}`);
  });

  await step('已上钟或非待上钟钟单的手牌号不受误伤', () => {
    const serving = maskWaitingTagInSummary('派单待接钟：S312 · 足疗 × 1（点钟 · 手牌 T099）', {
      refNo: 'ZD202612220099',
      kind: 'dispatch',
      waitingByRef,
      waitingTags,
    });
    expect(serving).toContain('T099');
  });
});
