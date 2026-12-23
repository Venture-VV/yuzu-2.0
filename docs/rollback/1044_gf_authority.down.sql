-- 先停审批与执行入口，保留完整备份。有在途新制度、代理、操作摘要或异议历史时禁止结构降级。
BEGIN;
LOCK TABLE gf_docs, gf_flows, gf_role_proxies, gf_flow_actions, gf_control_events IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM gf_control_events) OR EXISTS (SELECT 1 FROM gf_role_proxies)
    OR EXISTS (SELECT 1 FROM gf_flow_actions WHERE request_hash IS NOT NULL)
    OR EXISTS (SELECT 1 FROM gf_flows WHERE seat_snapshot ? 'policy') THEN
    RAISE EXCEPTION '已有业财法授权、签批或暂停历史，拒绝自动回退 1044。保留拦截及原记录，走前向修复';
  END IF;
END $$;
DROP TABLE gf_control_events;
ALTER TABLE gf_flow_actions DROP COLUMN proxy_id, DROP COLUMN request_hash;
DROP TABLE gf_role_proxies;
DELETE FROM schema_migrations WHERE version = '1044_gf_authority.sql';
COMMIT;
