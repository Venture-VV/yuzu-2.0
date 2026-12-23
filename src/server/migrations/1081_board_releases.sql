-- ERP 董事会看板。按店和营业日追加送审、复核及回退记录。见 docs/ERP.md。
-- 风险已知：只建新表并扩展作废类型，不回填历史数据。回滚见 docs/rollback/1081_board_releases.down.sql。
CREATE TABLE board_releases (
  id bigserial PRIMARY KEY,
  store_id bigint NOT NULL DEFAULT yuzu_store(),
  business_date date NOT NULL,
  action text NOT NULL,
  target_id bigint,
  actor_id bigint NOT NULL,
  author_id bigint NOT NULL,
  note text NOT NULL,
  evidence text NOT NULL,
  settlement_rev integer,
  summary jsonb NOT NULL,
  source_digest text NOT NULL,
  client_key uuid NOT NULL UNIQUE,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (store_id, business_date, id)
);
COMMENT ON TABLE board_releases IS '数据管理中心单店单营业日复核事件，按编号追加。发布或回退产生新快照，撤下保留历史';
COMMENT ON COLUMN board_releases.summary IS '项目经营汇总，金额均为整数分。无明细编号、手牌或原始文件';
COMMENT ON COLUMN board_releases.target_id IS '发布与退回指向原送审记录，回退与撤下指向历史发布版本';
COMMENT ON COLUMN board_releases.author_id IS '本份数据最初送审人，回退不改变';
COMMENT ON COLUMN board_releases.evidence IS '日结核对依据，外部日结须人工核对';
CREATE INDEX board_releases_target ON board_releases(store_id,business_date,target_id);
CREATE INDEX board_releases_actor ON board_releases(actor_id);
CREATE INDEX board_releases_author ON board_releases(author_id);
CREATE INDEX board_releases_recent ON board_releases(store_id,id DESC);
ALTER TABLE board_releases
  ADD CONSTRAINT board_store FOREIGN KEY (store_id) REFERENCES stores(id) NOT VALID,
  ADD CONSTRAINT board_target FOREIGN KEY (store_id,business_date,target_id) REFERENCES board_releases(store_id,business_date,id) NOT VALID,
  ADD CONSTRAINT board_actor FOREIGN KEY (actor_id) REFERENCES staff(id) NOT VALID,
  ADD CONSTRAINT board_author FOREIGN KEY (author_id) REFERENCES staff(id) NOT VALID,
  ADD CONSTRAINT board_state CHECK (
    (action='submit' AND target_id IS NULL AND actor_id=author_id) OR
    (action IN ('publish','reject','restore','withdraw') AND target_id IS NOT NULL AND target_id < id AND (action IN ('reject','withdraw') OR actor_id<>author_id))
  ) NOT VALID,
  ADD CONSTRAINT board_content CHECK (jsonb_typeof(summary)='object' AND length(btrim(note))>0 AND length(btrim(evidence))>0) NOT VALID;
CREATE TRIGGER board_releases_append_only BEFORE UPDATE OR DELETE ON board_releases FOR EACH ROW EXECUTE FUNCTION yuzu_forbid_mutation();
DO $$
DECLARE expression text;
BEGIN
 SELECT pg_get_expr(conbin, conrelid) INTO STRICT expression FROM pg_constraint
 WHERE conrelid='op_fences'::regclass AND conname='op_fences_op_type_check';
 ALTER TABLE op_fences DROP CONSTRAINT op_fences_op_type_check;
 EXECUTE format('ALTER TABLE op_fences ADD CONSTRAINT op_fences_op_type_check CHECK ((%s) OR op_type = ''board_release'') NOT VALID', expression);
END $$;
