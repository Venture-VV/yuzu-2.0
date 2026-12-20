-- 回滚 706_emenu_grid_layout.sql：版式约束收回到设计稿的 11 种（先回滚 707）。
-- 先在后台「电子菜单 → 分类与版面」把用工作台自定义版式的页换成 11 种里的一种：还有这样的页时下面加约束会失败，整段不生效。
-- 还要先在工作台「版式」里删掉所有自定义版式并发布：旧版本不认 templates 里 grid_ 开头的版式，存草稿会报「没有「grid_…」这种版式」。
ALTER TABLE emenu_pages DROP CONSTRAINT IF EXISTS emenu_pages_layout_check;
ALTER TABLE emenu_pages ADD CONSTRAINT emenu_pages_layout_check CHECK (layout IN ('cover', 'list_image', 'single_wide', 'single_left', 'single_right',
                                                                                 'duo_stagger', 'duo_row', 'duo_mixed', 'trio_row', 'trio_mixed', 'list_text'));
COMMENT ON COLUMN emenu_pages.layout IS NULL;
DELETE FROM schema_migrations WHERE version = '706_emenu_grid_layout.sql';
