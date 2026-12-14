// 只判断模式，连接数据库前校验。单进程沿用既有用法，只有临时回环库可显式启用模板。
export function useTemplate(workers: number, optedIn: boolean, url: string) {
  if (!optedIn && workers <= 1) return false;
  const u = new URL(url);
  const base = decodeURIComponent(u.pathname.slice(1));
  // 给 _w12345_old 留足空间，避免 PostgreSQL 截短标识符后与其他库相撞。
  if (!/^[a-zA-Z0-9_-]{1,50}$/.test(base) || !Number.isSafeInteger(workers) || workers < 1 || workers > 99999) throw new Error('模板模式需要有效的进程数和独立的短测试库名');
  if (optedIn && (u.protocol !== 'postgres:' || u.hostname !== '127.0.0.1' || !u.port || u.search || u.hash || !/^yuzu_test_[0-9a-f]{12}$/.test(base)))
    throw new Error('TEST_DB_TEMPLATE 只用于本机一次性测试库');
  return true;
}
