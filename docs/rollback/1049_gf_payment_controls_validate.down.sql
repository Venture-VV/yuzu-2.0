-- 单独回退保留验证结果，包括两类来源的外键和互斥约束。整组回退先暂停付款和特批、核清网银与在途，再按 1048、1046 的顺序操作。
DELETE FROM schema_migrations WHERE version = '1049_gf_payment_controls_validate.sql';
