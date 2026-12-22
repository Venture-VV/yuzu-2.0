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
