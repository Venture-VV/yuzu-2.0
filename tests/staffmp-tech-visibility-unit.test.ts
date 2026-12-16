// 重点观察：员工小程序「技师」图标仅保健部管理/员工与高级管理者可见，其他部门员工与管理者一律隐藏；到期 2027-02-15；来源本次修复 PR

import { describe, expect, it } from 'vitest';
import { techMobileVisibleInStaffMp } from '../src/server/modules/staffmp/auth';

describe('员工小程序「技师」入口可见范围', () => {
  it('保健部管理与员工可见', () => {
    expect(techMobileVisibleInStaffMp({ role: 'duty_manager', position: 'wellness.lead' })).toBe(true);
    expect(techMobileVisibleInStaffMp({ role: 'clerk', position: 'wellness.staff' })).toBe(true);
  });

  it('高级管理者（总裁、总经办、技术支持部及未选新岗位的店主/店总）可见', () => {
    expect(techMobileVisibleInStaffMp({ role: 'owner', position: 'president' })).toBe(true);
    expect(techMobileVisibleInStaffMp({ role: 'store_manager', position: 'gmo' })).toBe(true);
    expect(techMobileVisibleInStaffMp({ role: 'backoffice', position: 'tech.lead' })).toBe(true);
    expect(techMobileVisibleInStaffMp({ role: 'backoffice', position: 'tech.staff' })).toBe(true);
    expect(techMobileVisibleInStaffMp({ role: 'owner', position: null })).toBe(true);
    expect(techMobileVisibleInStaffMp({ role: 'store_manager', position: null })).toBe(true);
  });

  it('其他部门的员工与部门管理者一律隐藏（含人力行政部负责人、前厅/康美/财务/出品/保安/客服/自建部门及普通旧岗位）', () => {
    const hiddenPositions = [
      'hr.lead',
      'hr.staff',
      'front.lead',
      'front.staff',
      'male.lead',
      'female.staff',
      'ent.lead',
      'dining.lead',
      'dining.staff',
      'kangmei.lead',
      'kangmei.staff',
      'kitchen.lead',
      'eng.lead',
      'finance.lead',
      'finance.keeper',
      'outreach.lead',
      'vip.lead',
      'security.lead',
      'cs.lead',
      'xabcdefghi.lead',
      'xabcdefghi.staff',
    ] as const;
    for (const position of hiddenPositions) {
      expect(techMobileVisibleInStaffMp({ role: 'duty_manager', position }), position).toBe(false);
    }
    expect(techMobileVisibleInStaffMp({ role: 'duty_manager', position: null })).toBe(false);
    expect(techMobileVisibleInStaffMp({ role: 'clerk', position: null })).toBe(false);
    expect(techMobileVisibleInStaffMp({ role: 'backoffice', position: null })).toBe(false);
  });
});
