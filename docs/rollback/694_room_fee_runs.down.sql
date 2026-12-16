-- 回滚 694_room_fee_runs.sql（先回滚 695）：删掉房间计费单表与房费记录的 run_id。
-- 已经有计费单时中止：这些房的房费是照计费单收的，删了就对不上——先把门店开关「新房费计价」关掉、
-- 在审计日志与房态记录里导出留底，再手动处理。回滚以后代码也要回到 694 之前的版本。
-- 开始计费、撤销计费记成「房费」房间事件（detail.feeAction），回滚不用动事件种类约束。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM room_fee_runs) THEN
    RAISE EXCEPTION '已经有房间计费单，回滚前请先关掉「新房费计价」并在审计日志里导出留底';
  END IF;
END $$;
-- room_fee_charges 去掉 run_id（只追加的表：删列不改别的列，上面已经确认没有计费单，这一列都为空）
ALTER TABLE room_fee_charges DROP COLUMN run_id;
DROP TABLE room_fee_runs;
DELETE FROM schema_migrations WHERE version = '694_room_fee_runs.sql';
