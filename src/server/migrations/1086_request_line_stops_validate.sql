-- yuzu:no-transaction
-- 1085_request_line_stops.sql 的外键与 CHECK 校验（新表没有旧数据；采购单行的新列都是 0，照旧满足）。
-- 风险已知：VALIDATE 只取 SHARE UPDATE EXCLUSIVE 锁，不挡读写；只读一遍 purchase_order_lines、idempotency_keys、op_fences。
-- 回滚：docs/rollback/1086_request_line_stops_validate.down.sql。

ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_request_id_fkey;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_request_line_id_fkey;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_po_line_id_fkey;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_requested_by_fkey;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_decided_by_fkey;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_status_check;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_text_check;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_decided_check;
ALTER TABLE request_line_stops VALIDATE CONSTRAINT request_line_stops_approved_check;

ALTER TABLE purchase_order_lines VALIDATE CONSTRAINT purchase_order_lines_stopped_check;

ALTER TABLE idempotency_keys VALIDATE CONSTRAINT idempotency_keys_op_type_check;
ALTER TABLE op_fences VALIDATE CONSTRAINT op_fences_op_type_check;
