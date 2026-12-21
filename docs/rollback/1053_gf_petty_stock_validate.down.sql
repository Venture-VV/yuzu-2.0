-- 校验不改变数据。保留校验和唯一索引以保护已发生的收货，1052 安全回退时随列删除。
DELETE FROM schema_migrations WHERE version = '1053_gf_petty_stock_validate.sql';
