-- 校验不更改内容。先回滚本项，再处理 1081。
DELETE FROM schema_migrations WHERE version='1082_board_releases_validate.sql';
