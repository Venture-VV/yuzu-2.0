-- 库管收货的计量方式加「自定义单位」（店主 2026-12-13「库管收货分类单位需要支持选择按台数、按重量，或者自定义填写单位收货」，
-- docs/ERP_SUPPLY_1209.md 第 24 节，PENDING_DECISIONS ES45–ES47）：
--   收货行记下这一行是用什么单位点的（measure_unit，如「包」「托」「kg」）和 1 个这样的单位折合多少库存单位（measure_factor_milli，千分之一库存单位）。
--   按台 / 件数（count）不带这两列；按重量（weight）在库存单位本身是重量单位时不带，库存单位不是重量单位的要带（单位是 kg、斤等）；
--   自定义单位（custom）一定带。入库数量照旧按库存单位记（qty_milli 等不变），这两列只说明当时怎么点的数。
--   计量方式的 CHECK 换成含 custom 的；另加一条「有录入单位就要有换算、自定义必须有录入单位」的 CHECK；两条都先 NOT VALID，954 再校验。
--   明细守护触发器的受保护列加上这两列（生效以后不能改），其余照 950_inbound_shelf.sql 的定义。
-- 风险已知：只加两个可空的列；计量方式的约束先删再建成更宽的（旧行只有 count / weight / 空，都满足新约束），
--   删与建在同一个事务里，中间没有不受约束的写入；不改现有数据，出库、盘点、调拨、成本、应付都不读这两列。
-- 回滚：先 docs/rollback/954_receipt_measure_unit_validate.down.sql，再 docs/rollback/953_receipt_measure_unit.down.sql。

ALTER TABLE inv_doc_lines ADD COLUMN measure_unit text;
ALTER TABLE inv_doc_lines ADD COLUMN measure_factor_milli bigint;
COMMENT ON COLUMN inv_doc_lines.measure IS '收货的计量方式：count 按台 / 件数（整数）、weight 按重量（可有小数）、custom 自定义单位（2026-12-13）；别的单据与旧行为空';
COMMENT ON COLUMN inv_doc_lines.measure_unit IS '收货时点数用的单位（2026-12-13）：自定义单位的名称，或按重量收、库存单位不是重量单位时的重量单位（kg、斤等），最多 8 个字；按库存单位点的与旧行为空';
COMMENT ON COLUMN inv_doc_lines.measure_factor_milli IS '1 个 measure_unit 折合多少库存单位（千分之一库存单位，例：1 包 = 20 条 → 20000）；没有 measure_unit 的为空';

-- 风险已知：约束换成更宽的（多一个 custom），旧行都满足；同一个事务里删了马上建，NOT VALID 的约束对新写入照样生效
ALTER TABLE inv_doc_lines DROP CONSTRAINT inv_doc_lines_measure_ck;
ALTER TABLE inv_doc_lines ADD CONSTRAINT inv_doc_lines_measure_ck CHECK (measure IS NULL OR measure IN ('count', 'weight', 'custom')) NOT VALID;
ALTER TABLE inv_doc_lines ADD CONSTRAINT inv_doc_lines_measure_unit_ck CHECK (
  CASE
    WHEN measure_unit IS NULL THEN measure_factor_milli IS NULL AND measure IS DISTINCT FROM 'custom'
    ELSE coalesce(measure IN ('weight', 'custom'), false)
         AND char_length(measure_unit) BETWEEN 1 AND 8
         AND coalesce(measure_factor_milli > 0, false)
  END) NOT VALID;

-- 生效以后不能改录入单位与换算：明细守护触发器的受保护列加上这两列，其余照 950_inbound_shelf.sql 的定义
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
        NEW.batch_no, NEW.produced_on, NEW.expires_on, NEW.measure, NEW.shelf, NEW.measure_unit, NEW.measure_factor_milli)
       IS DISTINCT FROM
       (OLD.doc_id, OLD.material_id, OLD.qty_milli, OLD.factor_milli, OLD.price_cents, OLD.amount_cents,
        OLD.delivered_milli, OLD.rejected_milli, OLD.counted_milli, OLD.book_milli, OLD.source_line_id,
        OLD.batch_no, OLD.produced_on, OLD.expires_on, OLD.measure, OLD.shelf, OLD.measure_unit, OLD.measure_factor_milli)
       OR (OLD.po_line_id IS NOT NULL AND NEW.po_line_id IS DISTINCT FROM OLD.po_line_id) THEN
      RAISE EXCEPTION '已生效单据的明细不可修改' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
