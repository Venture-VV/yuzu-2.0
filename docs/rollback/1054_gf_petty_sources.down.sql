-- 已有供应商映射、零采原件或计价快照时不得抹去业务证据。
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM gf_petty_aliases) OR EXISTS (SELECT 1 FROM purchase_requests WHERE petty_day IS NOT NULL)
    OR EXISTS (SELECT 1 FROM erp_drafts WHERE petty_source IS NOT NULL)
    OR EXISTS (SELECT 1 FROM purchase_requests WHERE petty_source IS NOT NULL) THEN
   RAISE EXCEPTION '已有采购来源记录，请保留原件并核对在途';
 END IF;
END $$;
ALTER TABLE purchase_request_lines DROP COLUMN petty_unit_cents;
ALTER TABLE purchase_requests DROP COLUMN petty_day, DROP COLUMN petty_buyer_dept;
DROP TABLE gf_petty_aliases;
ALTER TABLE erp_drafts DROP COLUMN petty_source;
ALTER TABLE purchase_requests DROP COLUMN petty_source;
DELETE FROM schema_migrations WHERE version = '1054_gf_petty_sources.sql';
