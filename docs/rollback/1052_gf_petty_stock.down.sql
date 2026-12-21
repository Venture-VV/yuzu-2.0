-- 先停写与周任务。存在历史记录时仅回退应用，保留关联与账务，禁止自动删账。
BEGIN;
LOCK TABLE inv_docs, gf_petty_deliveries, gf_petty_receipts, gf_petty_offsets, gf_quota_weeks IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM gf_petty_deliveries)
     OR EXISTS (SELECT 1 FROM gf_petty_receipts)
     OR EXISTS (SELECT 1 FROM gf_petty_offsets)
     OR EXISTS (SELECT 1 FROM gf_quota_weeks) THEN
    RAISE EXCEPTION '已有零采或周公示记录，停止回退。先核对库存、原备用金和通知';
  END IF;
END $$;
ALTER TABLE inv_docs DROP CONSTRAINT inv_docs_check;
ALTER TABLE inv_docs DROP COLUMN gf_delivery_id;
ALTER TABLE inv_docs ADD CONSTRAINT inv_docs_check CHECK (doc_type <> 'receipt' OR supplier_id IS NOT NULL OR purchase_order_id IS NOT NULL);
DROP TABLE gf_quota_weeks;
DROP TABLE gf_petty_offsets;
DROP TABLE gf_petty_receipts;
DROP TABLE gf_petty_deliveries;
DELETE FROM schema_migrations WHERE version = '1052_gf_petty_stock.sql';
COMMIT;
