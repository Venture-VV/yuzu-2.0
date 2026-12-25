// 数据自检（账目、库存对不对得上）里的一项：把不对的几处查出来，一处都没有就是通过。

/** bad 是查出来不对的几处，show 说成一句话；通过时说明写 fine，不通过时把它们用 sep 连起来 */
export const checkItem = <T>(key: string, label: string, bad: readonly T[], show: (x: T) => string, fine = '一致', sep = '、') => ({
  key,
  label,
  ok: bad.length === 0,
  detail: bad.length ? bad.map(show).join(sep) : fine,
});
