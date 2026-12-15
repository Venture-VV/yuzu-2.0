-- 回滚 969_cs_reviews_wcp_validate.sql：只校验过约束，没有要撤的结构；先回滚它，再回滚 968。
DELETE FROM schema_migrations WHERE version = '969_cs_reviews_wcp_validate.sql';
