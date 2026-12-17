-- 回滚 994_seat_screen.sql：删掉座位屏下单表 seat_orders。
-- 已经有座位屏单时中止：这些单的账与钟单在账单明细、钟单里照旧留着，回滚只丢「是座位屏下的、谁撤的」这层记录；
-- 先导出留底（SELECT * FROM seat_orders），再手动删掉这些行后重跑本脚本。绑在床位上的座位屏是 room_terminals 的行，归 990 / 992 管，这里不动。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM seat_orders) THEN
    RAISE EXCEPTION '已经有座位屏单（seat_orders），回滚前请先导出留底并手动删掉这些行';
  END IF;
END $$;
DROP TABLE seat_orders;
DELETE FROM schema_migrations WHERE version = '994_seat_screen.sql';
