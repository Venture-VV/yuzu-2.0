-- 业财法 01、12、47、UX08。代理只对应一条直接授权，异议和补正按原事项追加。
-- 全集团与 gf_role_members、gf_docs 同范围，不按当前登录门店复制。旧审批快照、结论原样保留。
-- 回滚先 docs/rollback/1045_gf_authority_validate.down.sql，再 docs/rollback/1044_gf_authority.down.sql。
CREATE TABLE gf_role_proxies (
  id bigserial PRIMARY KEY,
  member_id bigint NOT NULL,
  agent_id bigint NOT NULL,
  valid_from date NOT NULL,
  valid_until date NOT NULL,
  reason text NOT NULL,
  created_by bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  client_key uuid NOT NULL UNIQUE,
  revoked_at timestamptz,
  revoked_by bigint,
  revoke_reason text,
  revoke_key uuid UNIQUE
);
ALTER TABLE gf_role_proxies ADD CONSTRAINT gf_proxy_member_fk FOREIGN KEY (member_id) REFERENCES gf_role_members(id) NOT VALID;
ALTER TABLE gf_role_proxies ADD CONSTRAINT gf_proxy_agent_fk FOREIGN KEY (agent_id) REFERENCES staff(id) NOT VALID;
ALTER TABLE gf_role_proxies ADD CONSTRAINT gf_proxy_created_fk FOREIGN KEY (created_by) REFERENCES staff(id) NOT VALID;
ALTER TABLE gf_role_proxies ADD CONSTRAINT gf_proxy_revoked_fk FOREIGN KEY (revoked_by) REFERENCES staff(id) NOT VALID;
ALTER TABLE gf_role_proxies ADD CONSTRAINT gf_proxy_valid CHECK (valid_from <= valid_until AND char_length(btrim(reason)) BETWEEN 2 AND 200 AND
  ((revoked_at IS NULL AND revoked_by IS NULL AND revoke_key IS NULL AND revoke_reason IS NULL) OR
   (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND revoke_key IS NOT NULL AND revoke_reason IS NOT NULL AND char_length(btrim(revoke_reason)) BETWEEN 2 AND 200))) NOT VALID;
CREATE INDEX gf_proxy_member_idx ON gf_role_proxies (member_id, valid_until);
CREATE INDEX gf_proxy_agent_idx ON gf_role_proxies (agent_id, valid_until);
CREATE INDEX gf_proxy_created_idx ON gf_role_proxies (created_by);
CREATE INDEX gf_proxy_revoked_idx ON gf_role_proxies (revoked_by);
CREATE TRIGGER gf_proxy_no_delete BEFORE DELETE ON gf_role_proxies FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_delete();
COMMENT ON TABLE gf_role_proxies IS '业财法限期审批代理。范围继承原授权，不转授角色或执行权限，撤销留痕';

ALTER TABLE gf_flow_actions ADD COLUMN proxy_id bigint, ADD COLUMN request_hash text;
ALTER TABLE gf_flow_actions ADD CONSTRAINT gf_action_proxy_fk FOREIGN KEY (proxy_id) REFERENCES gf_role_proxies(id) NOT VALID;
CREATE INDEX gf_action_proxy_idx ON gf_flow_actions (proxy_id) WHERE proxy_id IS NOT NULL;
COMMENT ON COLUMN gf_flow_actions.proxy_id IS '审批代理记录。空表示直接办理或旧记录';
COMMENT ON COLUMN gf_flow_actions.request_hash IS '审批原请求摘要，包含逐行结论。旧记录为空';

CREATE TABLE gf_control_events (
  id bigserial PRIMARY KEY,
  doc_id bigint NOT NULL,
  flow_id bigint NOT NULL,
  level integer NOT NULL,
  action text NOT NULL,
  state text NOT NULL,
  actor_id bigint NOT NULL,
  reason text NOT NULL,
  evidence text NOT NULL,
  requirement text NOT NULL DEFAULT '',
  due_on date,
  client_key uuid NOT NULL UNIQUE,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gf_control_events ADD CONSTRAINT gf_control_doc_fk FOREIGN KEY (doc_id) REFERENCES gf_docs(id) NOT VALID;
ALTER TABLE gf_control_events ADD CONSTRAINT gf_control_flow_fk FOREIGN KEY (flow_id) REFERENCES gf_flows(id) NOT VALID;
ALTER TABLE gf_control_events ADD CONSTRAINT gf_control_actor_fk FOREIGN KEY (actor_id) REFERENCES staff(id) NOT VALID;
ALTER TABLE gf_control_events ADD CONSTRAINT gf_control_state CHECK (level BETWEEN 1 AND 12 AND
  action IN ('pause','hard','return','supplement','explain','continue','condition','uphold','verify','terminate') AND
  state IN ('dispute','correction','review','cleared','terminated') AND
  char_length(btrim(reason)) BETWEEN 2 AND 500 AND char_length(btrim(evidence)) BETWEEN 2 AND 500 AND
  (state <> 'correction' OR (due_on IS NOT NULL AND char_length(btrim(requirement)) BETWEEN 2 AND 500))) NOT VALID;
CREATE INDEX gf_control_doc_idx ON gf_control_events (doc_id, id DESC);
CREATE INDEX gf_control_flow_idx ON gf_control_events (flow_id);
CREATE INDEX gf_control_actor_idx ON gf_control_events (actor_id);
CREATE TRIGGER gf_control_append_only BEFORE UPDATE OR DELETE ON gf_control_events FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();
COMMENT ON TABLE gf_control_events IS '业财法内控异议、裁决、补正、复核与恢复。只追加，按事项最后一条判定，责任人取原单发起人或对应授权岗';
COMMENT ON COLUMN gf_control_events.evidence IS '凭据编号或书面依据，不存原件';
COMMENT ON COLUMN gf_control_events.due_on IS '发起人补正截止日，门店自然日';
