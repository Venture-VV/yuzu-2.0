/** 财务导入预检。单店单营业日，金额用分，响应不含明细标识。 */
export const BOARD_FILE_LIMIT = 4 * 1024 * 1024;
export interface BoardPreview {
  businessDate: string;
  storeId: number;
  storeMatched: boolean;
  lines: number;
  orders: number;
  visits: number;
  revenue: number;
  perVisit: number;
  sales: number;
  discount: number;
  differenceLines: number;
  repeatedLines: number;
  negativeLines: number;
}

export const BOARD_CATEGORIES = ['康体', '浴票', '餐饮', '房费'] as const;
export type BoardGroup = { revenue: number; visits: number; orders: number };
export type BoardCategory = { name: string; revenue: number; visits: number };
export type BoardBreakdown = {
  categories: BoardCategory[] | null;
  team: BoardGroup;
  tiers: { visits: number; revenue: number }[];
};
export interface BoardTicket extends BoardPreview {
  revision?: number | null;
  ticket?: string;
  expectedId?: number;
  categories?: BoardCategory[] | null;
}
export const BOARD_ACTIONS = ['submit', 'publish', 'reject', 'restore', 'withdraw'] as const;
export type BoardAction = (typeof BOARD_ACTIONS)[number];
export const BOARD_LABELS: Record<BoardAction, string> = { submit: '送审', publish: '发布', reject: '退回', restore: '回退', withdraw: '撤下' };
export interface BoardEvent {
  id: number;
  action: BoardAction;
  businessDate: string;
  targetId: number | null;
  actorId: number;
  actorName: string;
  authorId: number;
  note: string;
  evidence: string;
  createdAt: string;
  settlementRev: number | null;
  summary: BoardPreview & BoardBreakdown;
}
export interface BoardHistory {
  days: { businessDate: string; head: number; pending: boolean; current: number | null; updatedAt: string }[];
  events: BoardEvent[];
}
export type BoardDay = BoardGroup & { businessDate: string; version: number; publishedAt: string; sales: number; discount: number; categories: BoardCategory[] | null };
export type BoardMonth = { month: string; team: BoardGroup; total: BoardGroup; tiers: BoardBreakdown['tiers'] };
export type BoardFeed = { storeId: number; days: BoardDay[]; months: BoardMonth[] };
