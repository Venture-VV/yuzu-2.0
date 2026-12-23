-- 回滚 1079_emenu_variant_layout.sql：版式约束收回到 11 种与 706 的自定义网格版式（先回滚 1080）。
-- 先在后台「电子菜单 → 分类与版面」把使用衍生版式（var_…）的页换成 11 种或 grid_ 版式：还有这样的页时下面加约束会失败，整段不生效。
DO $$
BEGIN
  ALTER TABLE emenu_pages DROP CONSTRAINT IF EXISTS emenu_pages_layout_check;
  ALTER TABLE emenu_pages ADD CONSTRAINT emenu_pages_layout_check CHECK (
    layout IN ('cover', 'list_image', 'single_wide', 'single_left', 'single_right',
               'duo_stagger', 'duo_row', 'duo_mixed', 'trio_row', 'trio_mixed', 'list_text')
    OR layout ~ '^grid_(one|two|three|four|five|six|seven|eight)_(one|two)_(row|rows|side)_[a-z]{1,4}$'
  );
  COMMENT ON COLUMN emenu_pages.layout IS '这一页的版式：设计稿的 11 种（cover、list_image……），或工作台里新建的自定义版式 grid_几道_几张_排法_后缀（2026-12-16，几道菜、每道几张图、怎么排写在编号里，名字与改过的样子在工作台版面里）';
  DELETE FROM schema_migrations WHERE version = '1079_emenu_variant_layout.sql';
END $$;
