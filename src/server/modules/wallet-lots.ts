// 临时替身：合入 B1 时整份用 B 线的。
import type { Tx } from '../db';

export const lotsEnabled = (settings: { walletLotsFrom: string | null }, date: string): boolean => settings.walletLotsFrom !== null && date >= settings.walletLotsFrom;
export async function holdLots(_tx: Tx, _lotIds: number[], _requestId: number): Promise<void> {}
export async function releaseLots(_tx: Tx, _requestId: number): Promise<void> {}
