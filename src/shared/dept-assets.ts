// 部门资产（店主 2026-12-25，docs/DEPT_ASSETS.md 第 4 节）：部门看自己的设备（资产卡片）。前后端共用。

import type { AssetCategory, AssetStatus } from './assets';

/** 部门看到的一张资产卡片：没有原值 */
export interface DeptAsset {
  id: number;
  assetNo: string;
  name: string;
  category: AssetCategory;
  status: AssetStatus;
  /** 放在小仓的哪个位置；没标为空，原来写的文字在 location */
  placeId: number | null;
  location: string;
  keeper: string;
  acquiredOn: string;
  version: number;
}
