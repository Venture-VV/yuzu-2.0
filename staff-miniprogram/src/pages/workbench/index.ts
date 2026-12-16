// 工作台（docs/STAFF_MP.md 第 2.4 节）：按要办的事分组的全部入口，顶上一个搜索框搜功能名（打「工资」出工资条、打「假」出请假与假期余额）。
// 每组只列这个人能用的入口（服务端在「我是谁」里给），整组都没有就不显示；未登录时展示常规功能导览并支持搜索，点击具体功能再按需登录。

import type { StaffMpEntryKey } from '../../../../src/shared/staffmp';
import type { GroupView } from '../../utils/entries';
import { entryGroups } from '../../utils/entries';
import { openLogin, optionalMe } from '../../utils/guard';
import { openPage } from '../../utils/nav';
import { largeTextOn } from '../../utils/prefs';
import { watchMe } from '../../utils/session';

/** 未登录浏览态可预览的工作台常规功能目录（纯静态导览，不暴露任何门店/员工数据） */
const GUEST_PREVIEW_ENTRIES: StaffMpEntryKey[] = [
  'punch',
  'schedule',
  'attendance',
  'leave',
  'approvals',
  'csReviewsHub',
  'payslips',
  'directory',
  'announcements',
  'knowledge',
  'academy',
];

let allowed: StaffMpEntryKey[] = [];
let signedIn = false;
let unwatch: (() => void) | null = null;

Page({
  data: {
    large: false,
    guest: false,
    keyword: '',
    groups: [] as GroupView[],
  },

  onLoad() {
    unwatch = watchMe((m) => {
      if (!m) return;
      signedIn = true;
      allowed = m.entries;
      this.setData({ guest: false, groups: entryGroups(allowed, this.data.keyword) });
    });
  },

  onUnload() {
    if (unwatch) unwatch();
    unwatch = null;
  },

  async onShow() {
    this.setData({ large: largeTextOn() });
    const me = await optionalMe();
    if (!me) {
      signedIn = false;
      allowed = GUEST_PREVIEW_ENTRIES;
      this.setData({ guest: true, groups: entryGroups(allowed, this.data.keyword) });
      return;
    }
    signedIn = true;
    allowed = me.entries;
    this.setData({ guest: false, groups: entryGroups(allowed, this.data.keyword) });
  },

  onKeyword(e: WechatMiniprogram.Input) {
    const keyword = e.detail.value;
    this.setData({ keyword, groups: entryGroups(allowed, keyword) });
  },

  onClear() {
    this.setData({ keyword: '', groups: entryGroups(allowed, '') });
  },

  onLogin() {
    openLogin();
  },

  onEntry(e: WechatMiniprogram.TouchEvent) {
    if (!signedIn) {
      openLogin();
      return;
    }
    const page = String(e.currentTarget.dataset.page || '');
    if (!page) return;
    openPage(page);
  },
});
