-- yuzu:no-transaction
-- 回滚见 docs/rollback/1055_gf_petty_sources_validate.down.sql。
CREATE INDEX CONCURRENTLY IF NOT EXISTS purchase_requests_petty_buyer ON purchase_requests(petty_buyer_dept, petty_day);
CREATE INDEX CONCURRENTLY IF NOT EXISTS purchase_requests_petty_source_day ON purchase_requests(entity_id, petty_day) WHERE payment_intent='dept_petty';
ALTER TABLE gf_petty_aliases VALIDATE CONSTRAINT gf_alias_entity;
ALTER TABLE gf_petty_aliases VALIDATE CONSTRAINT gf_alias_supplier;
ALTER TABLE gf_petty_aliases VALIDATE CONSTRAINT gf_alias_operator;
ALTER TABLE gf_petty_aliases VALIDATE CONSTRAINT gf_alias_name;
ALTER TABLE purchase_request_lines VALIDATE CONSTRAINT gf_petty_unit;
ALTER TABLE purchase_requests VALIDATE CONSTRAINT gf_petty_buyer;
