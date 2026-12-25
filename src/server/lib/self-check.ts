// 自检（cli check、备份核验、后台的数据核对）里一项的结果

/** bad 是查出来几条不对的，一条都没有才算过；说明过了写 good、没过写 wrong */
export const checkItem = (label: string, bad: number, wrong: string, good: string) => ({ label, ok: bad === 0, detail: bad ? wrong : good });
