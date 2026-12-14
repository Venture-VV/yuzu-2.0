-- 包房终端改成「一个终端号绑多台设备」（店主 2026-12-14《技师板块包房终端需求》，设计见 docs/ROOM_TERMINAL.md 第 2 节）：
-- 不再给每间房建一个「包房终端」账号；统一建一个终端号（岗位还是 room_terminal 的账号），每台设备用它登录后在设备上选房型、房号绑定。
--   ① room_terminals 加设备钥匙的摘要 device_hash（设备绑定时自己生成的随机钥匙，只存 sha256 十六进制；钥匙放在那台设备的 Cookie 里）。
--      空 = 2026-12-14 以前在后台按账号绑的旧做法：那几行照旧按账号认（一个账号一间），解绑以后就不再有新的这种行；
--   ② 「一个账号同时只绑一间」的部分唯一索引改成只管旧做法那几行（终端号要绑很多台设备）；
--      另建「一把设备钥匙同时只绑一间」的部分唯一索引；「一间房同时只有一台终端」的索引不变。
-- 不加操作编号类型（设备绑定原样重提按设备钥匙认出原来那一行）；不改现有数据。
-- 风险已知：只加一列可空列（不重写表）、换一条部分唯一索引（新索引只管 device_hash 为空的行，旧行全是空的，与原来管的是同一批行，不会建不起来）、
-- 加一条只管新列的 CHECK（先 NOT VALID，993 再 VALIDATE；旧行都是空，不会失败）。旧版本代码不读新列，回滚到上一版照旧按账号认。
-- 回滚：先 docs/rollback/993_room_terminal_device_validate.down.sql，再 docs/rollback/992_room_terminal_device.down.sql（已有按设备绑的行时中止）。

ALTER TABLE room_terminals ADD COLUMN device_hash text;
ALTER TABLE room_terminals ADD CONSTRAINT room_terminals_device_hash_check CHECK (device_hash IS NULL OR device_hash ~ '^[0-9a-f]{64}$') NOT VALID;

-- 风险已知：先建新的再删旧的，在同一个事务里；新索引管的行（旧做法、在用）就是旧索引在当时管的全部行
CREATE UNIQUE INDEX room_terminals_staff_legacy_uq ON room_terminals (staff_id) WHERE active AND device_hash IS NULL;
DROP INDEX room_terminals_staff_active_uq;
CREATE UNIQUE INDEX room_terminals_device_active_uq ON room_terminals (device_hash) WHERE active AND device_hash IS NOT NULL;

COMMENT ON TABLE room_terminals IS '包房技师终端：哪台设备（或旧做法的哪个账号）绑哪一间技师房；解绑只把 active 改成 false（历史留着）。没有金额列';
COMMENT ON COLUMN room_terminals.staff_id IS '用哪个终端号（岗位 room_terminal 的账号）绑的；旧做法（device_hash 为空）时就是那间房专用的账号';
COMMENT ON COLUMN room_terminals.device_hash IS '设备钥匙的 sha256（十六进制）：设备在房间里用终端号登录、选房型房号绑定时生成，钥匙只在那台设备上；空 = 旧做法，按账号认（一个账号一间）';
COMMENT ON COLUMN room_terminals.created_by IS '谁绑的：设备上绑的是登录的终端号，旧做法是后台操作的店长';
