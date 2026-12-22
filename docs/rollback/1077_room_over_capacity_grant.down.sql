-- 回滚 1077_room_over_capacity_grant.sql（防并发第一期）。先停服务、先备份；先执行 1078 的回滚。
-- 钟房选房间超员放行的当场授权（room_over_capacity）回滚后旧版本不认：回滚前先确认没有还在有效期里的（5 分钟）：
--   SELECT id FROM auth_grants WHERE purpose = 'room_over_capacity' AND used_at IS NULL AND expires_at > now();
-- 用过的授权留着（审计记着授权人）；有这种记录时约束不收窄，只去掉迁移记录。
DO $$
DECLARE expression text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth_grants WHERE purpose = 'room_over_capacity') THEN
    SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'auth_grants'::regclass AND conname = 'auth_grants_purpose_check';
    ALTER TABLE auth_grants DROP CONSTRAINT auth_grants_purpose_check;
    EXECUTE format('ALTER TABLE auth_grants ADD CONSTRAINT auth_grants_purpose_check CHECK (%s)', regexp_replace(expression, ' OR \(purpose = ''room_over_capacity''::text\)', '', 'g'));
  END IF;
END $$;
DELETE FROM schema_migrations WHERE version = '1077_room_over_capacity_grant.sql';
