-- 回滚 953_receipt_measure_unit.sql（收货的计量方式加自定义单位）。先停服务、先备份；只在回到这一版以前的版本时执行。先回滚 954。
-- 删的是收货行上「当时用什么单位点的数、怎么折合」的说明，数量、金额、库存、成本都不动（入库数量一直按库存单位记）。
-- 按自定义单位登记过的行（measure = 'custom'）旧版本不认识：计量方式改回空（旧版本按物料推断成按数量或按重量）。
-- 改的是已生效单据的明细，要先关明细守护触发器、改完再打开。
BEGIN;
-- 明细守护触发器先换回 950_inbound_shelf.sql 的定义（不再引用这两列），再删列
CREATE OR REPLACE FUNCTION yuzu_inv_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  doc_status text;
BEGIN
  SELECT status INTO doc_status FROM inv_docs WHERE id = OLD.doc_id;
  IF doc_status IN ('awaiting_supplier', 'confirmed', 'voided') THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION '已生效单据的明细不可删除' USING ERRCODE = 'P0001';
    END IF;
    IF (NEW.doc_id, NEW.material_id, NEW.qty_milli, NEW.factor_milli, NEW.price_cents, NEW.amount_cents,
        NEW.delivered_milli, NEW.rejected_milli, NEW.counted_milli, NEW.book_milli, NEW.source_line_id,
        NEW.batch_no, NEW.produced_on, NEW.expires_on, NEW.measure, NEW.shelf)
       IS DISTINCT FROM
       (OLD.doc_id, OLD.material_id, OLD.qty_milli, OLD.factor_milli, OLD.price_cents, OLD.amount_cents,
        OLD.delivered_milli, OLD.rejected_milli, OLD.counted_milli, OLD.book_milli, OLD.source_line_id,
        OLD.batch_no, OLD.produced_on, OLD.expires_on, OLD.measure, OLD.shelf)
       OR (OLD.po_line_id IS NOT NULL AND NEW.po_line_id IS DISTINCT FROM OLD.po_line_id) THEN
      RAISE EXCEPTION '已生效单据的明细不可修改' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE inv_doc_lines DROP CONSTRAINT IF EXISTS inv_doc_lines_measure_unit_ck;
ALTER TABLE inv_doc_lines DROP CONSTRAINT IF EXISTS inv_doc_lines_measure_ck;
ALTER TABLE inv_doc_lines DISABLE TRIGGER inv_doc_lines_guard;
UPDATE inv_doc_lines SET measure = CASE WHEN measure = 'custom' OR measure_unit IS NOT NULL THEN NULL ELSE measure END
 WHERE measure = 'custom' OR measure_unit IS NOT NULL;
ALTER TABLE inv_doc_lines ENABLE TRIGGER inv_doc_lines_guard;
ALTER TABLE inv_doc_lines DROP COLUMN IF EXISTS measure_factor_milli;
ALTER TABLE inv_doc_lines DROP COLUMN IF EXISTS measure_unit;
ALTER TABLE inv_doc_lines ADD CONSTRAINT inv_doc_lines_measure_ck CHECK (measure IS NULL OR measure IN ('count', 'weight'));
DELETE FROM schema_migrations WHERE version = '953_receipt_measure_unit.sql';
COMMIT;
