-- 回滚 1076_bill_line_login.sql（防并发 BK7 重复下单提醒）。先停服务、先备份；只在回到这一版以前的版本时执行。
-- 丢掉明细的「哪一处登录挂的」短标记：只影响重复下单提醒，账单、金额、流水不变。
BEGIN;
ALTER TABLE bill_lines DROP COLUMN IF EXISTS posted_login;
DELETE FROM schema_migrations WHERE version = '1076_bill_line_login.sql';
COMMIT;
