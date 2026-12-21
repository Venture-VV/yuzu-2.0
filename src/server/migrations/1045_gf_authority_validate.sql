-- yuzu:no-transaction
-- 核验 1044。回滚见 docs/rollback/1045_gf_authority_validate.down.sql。
ALTER TABLE gf_role_proxies VALIDATE CONSTRAINT gf_proxy_member_fk;
ALTER TABLE gf_role_proxies VALIDATE CONSTRAINT gf_proxy_agent_fk;
ALTER TABLE gf_role_proxies VALIDATE CONSTRAINT gf_proxy_created_fk;
ALTER TABLE gf_role_proxies VALIDATE CONSTRAINT gf_proxy_revoked_fk;
ALTER TABLE gf_role_proxies VALIDATE CONSTRAINT gf_proxy_valid;
ALTER TABLE gf_flow_actions VALIDATE CONSTRAINT gf_action_proxy_fk;
ALTER TABLE gf_control_events VALIDATE CONSTRAINT gf_control_doc_fk;
ALTER TABLE gf_control_events VALIDATE CONSTRAINT gf_control_flow_fk;
ALTER TABLE gf_control_events VALIDATE CONSTRAINT gf_control_actor_fk;
ALTER TABLE gf_control_events VALIDATE CONSTRAINT gf_control_state;
