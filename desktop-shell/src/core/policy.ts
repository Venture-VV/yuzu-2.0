// 外壳窗口的放行规则（docs/STORE_APPS.md 第 4 节）：只有门店系统那个源的页面能在外壳里开、能用摄像头；别的网址交给系统浏览器，别的权限一律拒。

/** 网址的源（小写）；不是 http(s) 的返回 null */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** 新窗口 / 跳转：同源在外壳里开；别的 http(s) 交系统浏览器；其余（file:、javascript:、自定义协议）不开 */
export function classifyUrl(url: string, server: string): 'inside' | 'external' | 'block' {
  const o = originOf(url);
  if (!o) return 'block';
  return server && o === server.toLowerCase() ? 'inside' : 'external';
}

/**
 * 页面要权限时放不放：只放门店系统源的摄像头（饭堂终端刷脸、前台拍照）。麦克风、定位、通知、剪贴板读取、串口、USB 等一律拒。
 * mediaTypes 是 Electron 给的 ['video'] / ['audio'] / ['video','audio']；没给（权限检查）时只看源。
 */
export function allowPermission(permission: string, requestingOrigin: string, server: string, mediaTypes?: readonly string[]): boolean {
  if (!server || originOf(requestingOrigin) !== server.toLowerCase()) return false;
  if (permission !== 'media') return false;
  if (!mediaTypes) return true;
  return mediaTypes.length > 0 && mediaTypes.every((t) => t === 'video');
}

/** 权限检查（不弹框的那种，例如 enumerateDevices 能不能看到设备名）：同样只认门店源的 media */
export function allowPermissionCheck(permission: string, requestingOrigin: string, server: string, mediaType?: string): boolean {
  if (!server || originOf(requestingOrigin) !== server.toLowerCase()) return false;
  return permission === 'media' && (mediaType === undefined || mediaType === 'video' || mediaType === 'unknown');
}

/** 加在 Chromium 自带 UA 后面：门店系统的日志、页面能认出是外壳 */
export const userAgentWith = (base: string, version: string) => `${base.replace(/\s*YuzuStore\/\S+/g, '')} YuzuStore/${version}`;
