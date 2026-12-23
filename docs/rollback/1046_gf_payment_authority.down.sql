-- 先停新入口、支付和自动提醒。已有授权或资金事实时拒绝降级，保留流水和附件，逐笔对账后向前修复。
BEGIN;
LOCK TABLE gf_payment_authorities, gf_payment_events, gf_payout_tasks IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM gf_payment_authorities) OR EXISTS (SELECT FROM gf_payment_events)
     OR EXISTS (SELECT FROM gf_payout_tasks) OR EXISTS (SELECT FROM gf_docs WHERE payload->>'paymentAuthorization' = 'true') THEN
    RAISE EXCEPTION '存在业务记录，不可回退紧急付款和凭证结构';
  END IF;
END $$;
DROP TABLE gf_payout_tasks, gf_payment_events, gf_payment_authorities;
DELETE FROM schema_migrations WHERE version = '1046_gf_payment_authority.sql';
COMMIT;
