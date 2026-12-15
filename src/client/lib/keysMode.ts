/**
 * iPad 不用快捷键（店主 2026-12-15）：「iPad 的话跟 PC 端区别是，iPad 不需要使用快捷键」。
 *
 * 认 iPad（也认 iPhone）：iPadOS 的 Safari 默认用「电脑版网站」，标识写的是 Macintosh，所以另看「Mac 而且有多点触控」
 * （照 react-aria 的 isIPad：platform 以 Mac 开头、maxTouchPoints > 1；Mac 电脑没有触屏，是 0）。
 * 商米 D3 Pro、小米平板是安卓，照旧有快捷键。认出来以后在 <html> 上记 data-keys="none"：
 * - 按钮里的键帽（<kbd>）不显示（styles.css），按钮只写字；
 * - 康美养生、休闲娱乐底部那一排快捷键、各页的键盘说明用 `nokeys:` 收起（操作在右栏都有按钮）；
 * - 点房间卡片不把光标放回底部输入框（iPad 上会弹出软键盘、盖住半个屏幕），要输入时点输入框；
 * - 房间卡片长按打开改房态的菜单（iPad 的 Safari 长按不出右键菜单）。
 * 一台设备想换：localStorage 里 yuzu.keys 写 on（照电脑）或 off（照 iPad），清掉回到自动。
 */
const KEY = 'yuzu.keys';

function detectNoKeys(): boolean {
  try {
    const pref = localStorage.getItem(KEY);
    if (pref === 'on') return false;
    if (pref === 'off') return true;
  } catch {
    // 隐私模式等读不了本机存储：按自动
  }
  const nav = navigator;
  if (/iPad|iPhone|iPod/.test(nav.userAgent)) return true;
  return nav.platform.startsWith('Mac') && nav.maxTouchPoints > 1;
}

let cached: boolean | null = null;

/** 这台设备不用快捷键（iPad）：页面打开时定下来，之后不变 */
export function noKeys(): boolean {
  if (cached === null) cached = typeof navigator !== 'undefined' && detectNoKeys();
  return cached;
}

/** 页面启动时调一次：在 <html> 上记下来，样式表的 `nokeys:` 跟着它 */
export function applyKeysMode(): void {
  if (noKeys()) document.documentElement.dataset.keys = 'none';
}

/** 说明文字分两种写法：电脑写按键（「退房按 F6」），iPad 写点哪个按钮（「点右边的「退房」」） */
export function keyed(withKeys: string, touch: string): string {
  return noKeys() ? touch : withKeys;
}
