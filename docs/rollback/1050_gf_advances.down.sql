-- 先停写并回滚 1051。保留已有资金、审批、操作及作废证据，有业务时只允许前向修复。
DO $$
DECLARE t text; c text; expr text; extra text;
BEGIN
  IF EXISTS (SELECT FROM schema_migrations WHERE version='1051_gf_advances_validate.sql')
    OR EXISTS (SELECT FROM gf_advance_events)
    OR EXISTS (SELECT FROM gf_docs WHERE doc_type='advance')
    OR EXISTS (SELECT FROM gf_flow_configs WHERE doc_type='advance')
    OR EXISTS (SELECT FROM idempotency_keys WHERE op_type='gf_advance')
    OR EXISTS (SELECT FROM op_fences WHERE op_type='gf_advance') THEN
    RAISE EXCEPTION '未撤回 1051 或已有备用金、借款记录，拒绝回退 1050';
  END IF;
  FOREACH t IN ARRAY ARRAY['gf_docs','idempotency_keys','op_fences'] LOOP
    c := t || CASE WHEN t = 'gf_docs' THEN '_doc_type_check' ELSE '_op_type_check' END;
    extra := CASE WHEN t = 'gf_docs' THEN 'doc_type <> ''advance''' ELSE 'op_type <> ''gf_advance''' END;
    SELECT pg_get_expr(conbin, conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid = t::regclass AND conname = c;
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I, ADD CONSTRAINT %I CHECK ((%s) AND (%s))', t,c,c,expr,extra);
  END LOOP;
END $$;
DROP TABLE gf_advance_events;
DELETE FROM schema_migrations WHERE version='1050_gf_advances.sql';
