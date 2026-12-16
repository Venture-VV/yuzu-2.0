-- 工作台自定义版式（店主 2026-12-16「在版式模块允许自定义创建版式，版式支持自定义添加菜品数量，一个菜品允许添加 1–2 张图片，
-- 默认配上对应文字和点菜按钮」，设计见 docs/EMENU_STUDIO_1216.md 第 6 节，PENDING_DECISIONS.md WP7–WP12）：
-- 后台排页时一页的版式除了设计稿的 11 种，还能选工作台里新建的一种。它的编号把几道菜（1–8）、每道几张图（1、2）、怎么排
-- （一排、两排、左图右字）写在里面：grid_几道_几张_排法_后缀（如 grid_four_two_row_kqm），与 src/shared/emenu-grid.ts 的
-- EMENU_GRID_KEY_PATTERN 一字不差（tests/emenu-grid-layout.test.ts 核对）。一页最多 8 道，emenu_page_dishes 的位置 0–9 不用改。
-- emenu_pages_layout_check 读出当时的约束表达式再 OR 上这种写法（照 162，不照 121 的旧名单重建），先 NOT VALID，707 再 VALIDATE。
-- 风险已知：只放宽一条约束，不加列、不改已有数据；原来的 11 种照旧都认。
-- 回滚：docs/rollback/706_emenu_grid_layout.down.sql（先把用自定义版式的页在后台换回 11 种）。

DO $$
DECLARE expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO expression FROM pg_constraint WHERE conrelid = 'emenu_pages'::regclass AND conname = 'emenu_pages_layout_check';
  IF expression IS NULL THEN RAISE EXCEPTION '原来的版式约束 emenu_pages_layout_check 不存在'; END IF;
  ALTER TABLE emenu_pages DROP CONSTRAINT emenu_pages_layout_check;
  EXECUTE format(
    'ALTER TABLE emenu_pages ADD CONSTRAINT emenu_pages_layout_check CHECK ((%s) OR layout ~ %L) NOT VALID',
    expression,
    '^grid_(one|two|three|four|five|six|seven|eight)_(one|two)_(row|rows|side)_[a-z]{1,4}$'
  );
END $$;

COMMENT ON COLUMN emenu_pages.layout IS '这一页的版式：设计稿的 11 种（cover、list_image……），或工作台里新建的自定义版式 grid_几道_几张_排法_后缀（2026-12-16，几道菜、每道几张图、怎么排写在编号里，名字与改过的样子在工作台版面里）';
