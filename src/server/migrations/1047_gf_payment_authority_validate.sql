-- yuzu:no-transaction
-- 1047 校验 1046（docs/GF_V2_BATCH1.md）。回滚见 docs/rollback/1047_gf_payment_authority_validate.down.sql。
ALTER TABLE gf_payment_authorities VALIDATE CONSTRAINT gf_pa_source_fk;
ALTER TABLE gf_payment_authorities VALIDATE CONSTRAINT gf_pa_store_fk;
ALTER TABLE gf_payment_authorities VALIDATE CONSTRAINT gf_pa_supplier_fk;
ALTER TABLE gf_payment_authorities VALIDATE CONSTRAINT gf_pa_scope_ck;
ALTER TABLE gf_payment_events VALIDATE CONSTRAINT gf_pe_store_fk;
ALTER TABLE gf_payment_events VALIDATE CONSTRAINT gf_pe_doc_fk;
ALTER TABLE gf_payment_events VALIDATE CONSTRAINT gf_pe_flow_fk;
ALTER TABLE gf_payment_events VALIDATE CONSTRAINT gf_pe_payout_fk;
ALTER TABLE gf_payment_events VALIDATE CONSTRAINT gf_pe_staff_fk;
ALTER TABLE gf_payment_events VALIDATE CONSTRAINT gf_pe_kind_ck;
ALTER TABLE gf_payout_tasks VALIDATE CONSTRAINT gf_pt_payout_fk;
ALTER TABLE gf_payout_tasks VALIDATE CONSTRAINT gf_pt_store_fk;
