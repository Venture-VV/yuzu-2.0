-- yuzu:no-transaction
-- 校验董事会版本及作废类型。回滚见 docs/rollback/1082_board_releases_validate.down.sql。
ALTER TABLE board_releases VALIDATE CONSTRAINT board_store;
ALTER TABLE board_releases VALIDATE CONSTRAINT board_target;
ALTER TABLE board_releases VALIDATE CONSTRAINT board_actor;
ALTER TABLE board_releases VALIDATE CONSTRAINT board_author;
ALTER TABLE board_releases VALIDATE CONSTRAINT board_state;
ALTER TABLE board_releases VALIDATE CONSTRAINT board_content;
ALTER TABLE op_fences VALIDATE CONSTRAINT op_fences_op_type_check;
