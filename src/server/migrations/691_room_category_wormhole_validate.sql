-- yuzu:no-transaction
-- 690_room_category_wormhole.sql 的种类 CHECK 校验（原有的行都是旧的四种取值，房型一家店几十行，校验很快）。
-- 风险已知：新约束只多认一种取值，原有的行都满足，VALIDATE 不会失败。
-- 回滚：docs/rollback/691_room_category_wormhole_validate.down.sql。

ALTER TABLE room_categories VALIDATE CONSTRAINT room_categories_source_check;
