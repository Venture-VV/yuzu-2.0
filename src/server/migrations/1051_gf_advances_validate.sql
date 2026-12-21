-- yuzu:no-transaction
-- 1050_gf_advances.sql 的增量约束
ALTER TABLE gf_docs VALIDATE CONSTRAINT gf_docs_doc_type_check;
ALTER TABLE idempotency_keys VALIDATE CONSTRAINT idempotency_keys_op_type_check;
ALTER TABLE op_fences VALIDATE CONSTRAINT op_fences_op_type_check;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_kind;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_store_fk;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_entity_fk;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_department_fk;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_doc_fk;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_advance_fk;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_holder_fk;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_successor_fk;
ALTER TABLE gf_advance_events VALIDATE CONSTRAINT gf_adv_actor_fk;
