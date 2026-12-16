// 页面显示时核对登录（docs/STAFF_MP.md 第 6 节、第 2.8 节）：
//   · 等小程序启动时的那一次刷新做完（app.ts 的 boot）；
//   · 底部五个 Tab 页使用 optionalMe()：未登录时停留在浏览态（不强制拉去登录页、不反复弹窗，符合微信审核规范），
//     用户主动点击需要身份的业务功能或「去登录」时再通过 openLogin() 打开登录页，登录页提供显著「暂不登录，先浏览」与返回按钮；
//   · 已登录但第一次要改密码、老账号要选新岗位的，照旧带去改密码页 / 选岗位页；
//   · 没信号、但手机上存着「我是谁」的：照样进页面，用上次的样子（页面上标「之前的信息」）。

import type { StaffMpMe } from '../../../src/shared/staffmp';
import { currentMe, hasSession } from './session';

interface AppData {
  globalData: { needLogin: boolean; booting: Promise<void> | null; renderedEarly: boolean };
}

/** 主动去登录页：优先 navigateTo（保留返回路径与「暂不登录，先浏览」），页面栈满时再退回 reLaunch */
export function openLogin(): void {
  wx.navigateTo({
    url: '/pages/login/index',
    fail: () => wx.reLaunch({ url: '/pages/login/index' }),
  });
}

/**
 * 底部 Tab 页用：已登录返回「我是谁」（必要时去改密码/选岗位）；未登录返回 null，留在当前页展示未登录浏览态，不强制跳登录页。
 */
export async function optionalMe(): Promise<StaffMpMe | null> {
  const app = getApp<AppData>();
  const cached = hasSession() ? currentMe() : null;
  if (app.globalData.booting) {
    if (cached) app.globalData.renderedEarly = true;
    else await app.globalData.booting;
  }
  const me = currentMe();
  if (app.globalData.needLogin || !hasSession() || !me) return null;
  if (me.mustChangePassword) {
    wx.reLaunch({ url: '/pages/password/index?first=1' });
    return null;
  }
  if (me.needsPosition) {
    wx.reLaunch({ url: '/pages/position/index' });
    return null;
  }
  return me;
}

/** 必须登录的二级功能页用：未登录时打开登录页（可取消返回）并返回 null */
export async function requireMe(): Promise<StaffMpMe | null> {
  const me = await optionalMe();
  if (!me) {
    const cur = currentMe();
    // 只有真正未登录时才打开登录页；改密码/选岗位已在 optionalMe 里跳转
    if (!hasSession() || !cur || getApp<AppData>().globalData.needLogin) openLogin();
    return null;
  }
  return me;
}

/** 登录、改密码、选岗位做完以后回首页 */
export function enterApp(): void {
  getApp<AppData>().globalData.needLogin = false;
  wx.reLaunch({ url: '/pages/today/index' });
}

/** 接口回 401（登录过期、悄悄重新登录也不行）或主动退出：去登录页（仍可取消返回浏览） */
export function toLogin(): void {
  getApp<AppData>().globalData.needLogin = true;
  openLogin();
}
