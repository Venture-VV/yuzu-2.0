-- yuzu:no-transaction
-- 994_seat_screen.sql 的外键与 CHECK 校验（新表没有旧数据，校验很快）。
-- 风险已知：新表没有旧数据，VALIDATE 不会失败。
-- 回滚：docs/rollback/995_seat_screen_validate.down.sql。

ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_store_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_terminal_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_space_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_visit_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_tag_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_technician_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_item_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_session_id_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_created_by_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_cancelled_by_fkey;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_amount_check;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_status_check;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_cancel_check;
ALTER TABLE seat_orders VALIDATE CONSTRAINT seat_orders_cancel_reason_check;
