// 对客按摩双 APK（包房按摩 / 休息按摩，店主 2026-12-19，方式 C）：
//   · 独立路由组 /api/room-terminal/guest-massage/*（复用包房终端设备 Cookie 作用域 /api/room-terminal，与现有座位屏 /api/room-terminal/seat 互不干扰）；
//   · 同房间多 APK 共存：支持包房按摩（com.yuzu.roommassage）与休息按摩（com.yuzu.loungemassage）在同台客房电视上共享同一间房的终端绑定（yuzu_gm_space Cookie），
//     互不踢下线，后台解绑该房后两包同时失效；且支持绑定「客房」业态；
//   · 项目目录实时读取系统按摩项目分类（item_room_groups）与时长（service_items.duration_minutes），不写死清单；
//   · 下单前强制由员工刷固定权限卡（massage_unlock_cards）解锁，签发一次性短时凭证（guest_massage_unlocks）；
//   · 方式 C 履约：
//       - 休息按摩（mode = 'lounge'）：直连挂账派钟（复用 postChargesTx + seat_orders），同时记 guest_massage_orders 并 0.5 秒唤醒康美；
//       - 包房按摩（mode = 'room'）：暂不扣账，记 guest_massage_orders（status = 'pending'）并 0.5 秒实时推送至康美「项目安排」一键带入排房出单；
//   · 加锁顺序（docs/LOCKING.md「对客按摩 APK」）：
//       - 权限卡绑卡：lockCardBindings → 员工 FOR SHARE → 查手牌/技师工牌/旧权限卡/解锁卡互斥 → 插入；
//       - 休息按摩下单：runIdempotent(bill_post) → 来访 → 账单 → 技师队列 → guest_massage_unlocks(FOR UPDATE) → 挂账派钟 → 插 seat_orders & guest_massage_orders；
//       - 包房按摩下单：来访(FOR SHARE) → guest_massage_unlocks(FOR UPDATE) → 插 guest_massage_orders；
//       - 康美知晓/已排房/取消：guest_massage_orders(FOR UPDATE) → 更新状态。

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { defaultTier } from '@shared/catalog';
import { CARD_UID_PATTERN, normalizeCardUid } from '@shared/frontdesk-risk';
import {
  DEFAULT_GUEST_MASSAGE_CONFIG,
  durationOptionsOf,
  groupsForMode,
  GUEST_MASSAGE_CANCEL_REASON_MAX,
  GUEST_MASSAGE_CONFIG_KEY,
  GUEST_MASSAGE_LIVE_WAIT_SECONDS,
  GUEST_MASSAGE_MODES,
  GUEST_MASSAGE_UNLOCK_TTL_MAX,
  GUEST_MASSAGE_UNLOCK_TTL_MIN,
  normalizeGuestMassageConfig,
  type GuestMassageAdminView,
  type GuestMassageConfig,
  type GuestMassageDeskOrder,
  type GuestMassageItem,
  type GuestMassageLivePayload,
  type GuestMassageMode,
  type GuestMassageOrderView,
  type GuestMassageTagCheck,
  type GuestMassageTech,
  type GuestMassageUnlockView,
  type GuestMassageView,
  type MassageUnlockCardRow,
} from '@shared/guest-massage';
import { ROLE_LABELS } from '@shared/labels';
import { can } from '@shared/permissions';
import { DEVICE_KEY_PATTERN, maskTag, ROOM_TERMINAL_DEVICE_COOKIE } from '@shared/room-terminal';
import { isTechnicianBusinessType, spaceLabel } from '@shared/spaces';
import { isLobbyBusinessType } from '@shared/room-center';
import type { CustomerTech } from '@shared/technician-ranking';
import { canServe, TECH_TIER_LABELS, tierFor } from '@shared/technicians';
import { isUniqueViolation, type Db } from '../db';
import { guard, guardAny } from '../auth/guard';
import { writeAudit } from '../lib/audit';
import { lockCardBindings } from '../lib/card-bindings';
import { ctxOf, type Actor, type Deps, type OpContext } from '../lib/context';
import { conflict, notFound, unprocessable } from '../lib/errors';
import { saveRuleSetting } from '../lib/rule-settings';
import { currentStoreId, DEFAULT_STORE_ID } from '../lib/store-context';
import { settingRow } from '../lib/store-settings';
import { idParam, parse, positiveCents } from '../lib/validate';
import { assertBillUnlocked, assertOpen, businessDate, hashRequest, loadBills, lockVisits, runIdempotent, setTxTimeouts } from './frontdesk';
import { readBlobBuffer } from './blobs';
import { busySessionOf, lockQueue, offStatus, statusMap } from './clockroom';
import { GUEST_MASSAGE_LIVE_RECHECK_MS, waitForGuestMassageChange, wakeGuestMassageWatchers } from './guest-massage-live';
import { itemCategoryOptions } from './item-room-groups';
import { loadPricedItems, priceLine } from './pricing';
import { groupDispatchOf } from './room-dispatch';
import { bindDevice, bindOptions, bindWindowOf, deviceOf, requireBound, type Bound } from './room-terminal';
import { customerRanking } from './technician-ranking';
import { loadTechnicianRules, loadTechnicians } from './technicians';

/** 同房双 APK 共绑 Cookie（不踢掉另一只 APK 或包房终端），只发给 /api/room-terminal 路径 */
export const GUEST_MASSAGE_COBIND_COOKIE = 'yuzu_gm_space';
const COBIND_COOKIE_DAYS = 365;
const COBIND_PATTERN = /^(\d+):([0-9a-f]{32})$/;
const UNLOCK_TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const GUEST_ROOM_TYPE = '客房';

const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
const maskCardUid = (uid: string) => (uid.length <= 4 ? uid : `••••${uid.slice(-4)}`);
const photoUrl = (photoId: number) => `/api/room-terminal/guest-massage/photos/${photoId}`;
const proxyPhotos = (urls: readonly string[]) => urls.flatMap((u) => (/\/(\d+)$/.exec(u) ? [photoUrl(Number(/\/(\d+)$/.exec(u)![1]))] : []));
const techStatusOf = (s: CustomerTech['status']): GuestMassageTech['status'] => (s === 'rest' ? 'off' : s);

const staffInStore = (db: Db, store: number) => db`(EXISTS (SELECT 1 FROM staff_stores x WHERE x.staff_id = s.id AND x.store_id = ${store})
  OR (NOT EXISTS (SELECT 1 FROM staff_stores x WHERE x.staff_id = s.id) AND ${store}::bigint = ${DEFAULT_STORE_ID}::bigint))`;

const CardUidInput = z.string('请刷卡').transform(normalizeCardUid).pipe(z.string().regex(CARD_UID_PATTERN, '没读清这张卡：请贴近读卡器感应区再刷一次'));
const ModeSchema = z.enum(GUEST_MASSAGE_MODES, '按摩模式不正确');

// ───────────────────────── 终端绑定与同房共存 ─────────────────────────

interface BoundSpace extends Bound {
  code: string;
  label: string;
  businessType: string;
}

/** 读这台对客按摩 APK 绑定的空间：优先标准终端 Cookie，其次同房共绑 Cookie（yuzu_gm_space） */
async function resolveBoundSpace(db: Db, req: FastifyRequest): Promise<BoundSpace> {
  const actor = req.actor;
  const store = currentStoreId();
  let bound: Bound | null = null;
  try {
    bound = await requireBound(db, actor, deviceOf(req));
  } catch {
    bound = null;
  }
  if (!bound) {
    const raw = req.cookies[GUEST_MASSAGE_COBIND_COOKIE];
    const m = raw ? COBIND_PATTERN.exec(raw) : null;
    if (m) {
      const tid = Number(m[1]);
      const prefix = m[2]!;
      const [row] = await db<{ id: number; spaceId: number; note: string; deviceHash: string | null }[]>`
        SELECT id, space_id, note, device_hash FROM room_terminals
        WHERE id = ${tid} AND staff_id = ${actor.id} AND store_id = ${store} AND active`;
      if (row?.deviceHash && row.deviceHash.length >= 32) {
        const expected = Buffer.from(row.deviceHash.slice(0, 32), 'utf8');
        const actual = Buffer.from(prefix, 'utf8');
        if (expected.length === actual.length && timingSafeEqual(expected, actual)) {
          bound = { id: Number(row.id), spaceId: Number(row.spaceId), note: row.note, byDevice: true };
        }
      }
    }
  }
  if (!bound) throw conflict('TERMINAL_NOT_BOUND', '这台设备还没绑房间 / 床位：请用终端号登录后选定房间或床位');
  const [sp] = await db<{ code: string; displayName: string; businessType: string }[]>`
    SELECT coalesce(bed_no, code) AS code, display_name, business_type FROM spaces WHERE id = ${bound.spaceId} AND store_id = ${store}`;
  if (!sp) throw conflict('TERMINAL_NOT_BOUND', '绑定的房间已不存在，请重新绑定');
  const label = isLobbyBusinessType(sp.businessType) ? sp.code : spaceLabel(sp.code, sp.displayName);
  return { ...bound, code: sp.code, label, businessType: sp.businessType };
}

const GuestBindInput = z.object({
  deviceKey: z.string('缺少设备钥匙，请刷新后重试').regex(DEVICE_KEY_PATTERN, '设备钥匙不正确，请刷新后重试'),
  spaceId: z.number('请选择房号 / 床位').int().positive('请选择房号 / 床位'),
  replace: z.boolean().default(false),
  /** 同终端号下已有终端绑在这间房时共绑（不踢掉另一只 APK 或包房终端） */
  coBind: z.boolean().default(true),
});

/** 对客按摩 APK 绑房：支持技师房、休息大厅床位与客房；同终端号已在用的房间默认共绑，互不踢出 */
async function bindGuestMassageDevice(deps: Deps, req: FastifyRequest, reply: FastifyReply, raw: unknown, ctx: OpContext): Promise<{ mode: 'primary' | 'cobind' }> {
  const input = parse(GuestBindInput, raw);
  const bindable = await bindWindowOf(deps.sql, req);
  const store = currentStoreId();
  const actor = ctx.actor;
  const setCookie = (name: string, value: string) =>
    reply.setCookie(name, value, {
      httpOnly: true,
      sameSite: 'strict',
      secure: req.protocol === 'https' || deps.config.cookieSecure,
      path: '/api/room-terminal',
      maxAge: COBIND_COOKIE_DAYS * 86_400,
    });

  // 同终端号在这间房已经有一台按设备绑定的终端且开启 coBind：直接共绑，不踢掉已有 APK / 包房终端
  if (input.coBind && !input.replace && actor.role === 'room_terminal' && bindable.secondsLeft > 0) {
    const [existing] = await deps.sql<{ id: number; spaceId: number; deviceHash: string | null }[]>`
      SELECT id, space_id, device_hash FROM room_terminals
      WHERE space_id = ${input.spaceId} AND staff_id = ${actor.id} AND store_id = ${store} AND active AND device_hash IS NOT NULL
      ORDER BY id DESC LIMIT 1`;
    if (existing?.deviceHash && existing.deviceHash.length >= 32) {
      const [sp] = await deps.sql<{ businessType: string; active: boolean; deleted: boolean }[]>`
        SELECT business_type, active, deleted_at IS NOT NULL AS deleted FROM spaces WHERE id = ${input.spaceId} AND store_id = ${store}`;
      if (
        sp &&
        sp.active &&
        !sp.deleted &&
        (isTechnicianBusinessType(sp.businessType) || isLobbyBusinessType(sp.businessType) || sp.businessType === GUEST_ROOM_TYPE || (await groupDispatchOf(deps.sql, input.spaceId)))
      ) {
        setCookie(GUEST_MASSAGE_COBIND_COOKIE, `${Number(existing.id)}:${existing.deviceHash.slice(0, 32)}`);
        return { mode: 'cobind' };
      }
    }
  }

  const key = await bindDevice(deps, { deviceKey: input.deviceKey, spaceId: input.spaceId, replace: input.replace }, ctx, bindable, req.cookies[ROOM_TERMINAL_DEVICE_COOKIE] ?? null, {
    allowGuestRooms: true,
  });
  setCookie(ROOM_TERMINAL_DEVICE_COOKIE, key);
  reply.clearCookie(GUEST_MASSAGE_COBIND_COOKIE, { path: '/api/room-terminal' });
  return { mode: 'primary' };
}

// ───────────────────────── 配置读写 ─────────────────────────

export async function loadGuestMassageConfig(db: Db): Promise<GuestMassageConfig> {
  const row = await settingRow<unknown>(db, GUEST_MASSAGE_CONFIG_KEY);
  return row ? normalizeGuestMassageConfig(row.value) : { ...DEFAULT_GUEST_MASSAGE_CONFIG };
}

const ConfigInput = z.object({
  roomGroups: z.array(z.string().trim().min(1).max(20)).max(40).default([]),
  loungeGroups: z.array(z.string().trim().min(1).max(20)).max(40).default([]),
  unlockTtlSeconds: z.number().int().min(GUEST_MASSAGE_UNLOCK_TTL_MIN).max(GUEST_MASSAGE_UNLOCK_TTL_MAX).default(60),
  showPriceOnConfirm: z.boolean().default(true),
});

export async function saveGuestMassageConfig(deps: Deps, raw: unknown, ctx: OpContext): Promise<GuestMassageConfig> {
  const input = parse(ConfigInput, raw);
  return saveRuleSetting(
    deps.sql,
    GUEST_MASSAGE_CONFIG_KEY,
    (tx) => loadGuestMassageConfig(tx),
    () => normalizeGuestMassageConfig(input),
    ctx,
  );
}

// ───────────────────────── 对客目录（系统项目分类 + 时长 + 技师） ─────────────────────────

/** 构造包房按摩 / 休息按摩对客整页数据 */
export async function guestMassageView(deps: Deps, bound: BoundSpace, mode: GuestMassageMode): Promise<GuestMassageView> {
  const { sql } = deps;
  const [config, allGroupOptions, ranking, rules] = await Promise.all([loadGuestMassageConfig(sql), itemCategoryOptions(sql), customerRanking(sql, deps), loadTechnicianRules(sql)]);

  const activeGroups = groupsForMode(allGroupOptions, mode, config);
  const groupSet = new Set(activeGroups);

  // 取在用、需技师、固定价项目，并带上系统项目分类（优先 item_room_groups.name，否则 service_items.category）
  const rawItems = await sql<{ id: number; name: string; category: string; groupName: string; durationMinutes: number | null }[]>`
    SELECT i.id::int AS id, i.name, btrim(i.category) AS category,
           coalesce(g.name, nullif(btrim(i.category), ''), '其他') AS group_name,
           i.duration_minutes
    FROM service_items i
    LEFT JOIN item_room_groups g ON g.id = i.room_group_id
    WHERE i.active AND i.technician_required AND i.dish_deleted_at IS NULL AND i.price_mode = 'fixed'
    ORDER BY coalesce(g.sort_order, 9999), coalesce(i.catalog_sort, i.sort_order), i.sort_order, i.id`;

  const modeItems = rawItems.filter((it) => groupSet.has(it.groupName));
  const ids = modeItems.map((it) => it.id);
  const pricedMap = await loadPricedItems(sql, ids);

  // 技师列表：沿用对客榜单口径（在职、挂牌、未停牌、有照片、开对客展示）；推荐标取新人榜置顶或人气榜前三
  const recommended = new Set<number>([...ranking.boards.newcomer.filter((e) => e.pinned).map((e) => e.techId), ...ranking.boards.popular.slice(0, 3).map((e) => e.techId)]);
  const visibleTechs = ranking.techs.filter((t) => t.photos.length > 0);
  const techDetails = await loadTechnicians(
    sql,
    visibleTechs.map((t) => t.id),
  );

  // 为每个项目匹配可做技师及按技师等级实时算价
  const techItemsMap = new Map<number, number[]>();
  const items: GuestMassageItem[] = [];
  for (const row of modeItems) {
    const pricedItem = pricedMap.get(row.id);
    if (!pricedItem) continue;
    const base = defaultTier(pricedItem.prices);
    if (!base) continue;

    const priceByTech: Record<number, { priceCents: number; tierLabel: string }> = {};
    const techIds: number[] = [];
    let minPrice = Infinity;

    for (const ct of visibleTechs) {
      const full = techDetails.get(ct.id);
      if (!full || canServe(full, pricedItem, rules.tierByGrade)) continue;
      const tier = tierFor(full, pricedItem, base, rules.tierByGrade);
      try {
        const q = priceLine(pricedItem, tier, 1, '');
        priceByTech[ct.id] = { priceCents: q.unitPrice, tierLabel: pricedItem.prices.length > 1 ? `${TECH_TIER_LABELS[tier]}价` : '' };
        if (q.unitPrice < minPrice) minPrice = q.unitPrice;
        techIds.push(ct.id);
        const list = techItemsMap.get(ct.id) ?? [];
        list.push(row.id);
        techItemsMap.set(ct.id, list);
      } catch {
        continue;
      }
    }

    if (!Number.isFinite(minPrice)) {
      try {
        minPrice = priceLine(pricedItem, base, 1, '').unitPrice;
      } catch {
        continue;
      }
    }

    items.push({
      id: row.id,
      name: pricedItem.name,
      groupName: row.groupName,
      category: pricedItem.category || row.category || '其他',
      durationMinutes: row.durationMinutes,
      minPriceCents: minPrice,
      priceByTech,
      techIds,
    });
  }

  // 只保留当前有项目的分类顺序（若全空则保留 activeGroups 供提示）
  const presentGroups = activeGroups.filter((g) => items.some((it) => it.groupName === g));
  const groups = presentGroups.length > 0 ? presentGroups : activeGroups;

  const techs: GuestMassageTech[] = visibleTechs.map((t) => ({
    id: t.id,
    techNo: t.techNo,
    name: t.name,
    kind: t.kind,
    gradeLabel: t.gradeLabel,
    star: t.star,
    photos: proxyPhotos(t.photos),
    intro: t.intro,
    specialties: t.skillTags,
    status: techStatusOf(t.status),
    freeInMinutes: t.freeInMinutes,
    hiredDays: t.hiredDays,
    isRecommended: recommended.has(t.id),
    itemIds: techItemsMap.get(t.id) ?? [],
  }));

  return {
    serverTime: new Date().toISOString(),
    mode,
    space: { id: bound.spaceId, code: bound.code, label: bound.label, businessType: bound.businessType },
    config,
    groups,
    durations: durationOptionsOf(items),
    items,
    techs,
  };
}

// ───────────────────────── 员工固定权限卡管理（后台） ─────────────────────────

const BindUnlockCardInput = z.object({
  staffId: z.number('请选择员工').int().positive('请选择员工'),
  cardUid: CardUidInput,
  label: z.string().trim().max(40, '卡片备注最多 40 个字').default(''),
});

export async function listGuestMassageAdmin(deps: Deps, actor: Actor): Promise<GuestMassageAdminView> {
  const { sql } = deps;
  const store = currentStoreId();
  const [config, allGroups, cardRows, staffRows] = await Promise.all([
    loadGuestMassageConfig(sql),
    itemCategoryOptions(sql),
    sql<
      {
        id: number;
        staffId: number;
        staffName: string;
        staffRole: string;
        staffActive: boolean;
        cardUid: string;
        label: string;
        active: boolean;
        createdByName: string;
        createdAt: Date;
        revokedByName: string | null;
        revokedAt: Date | null;
      }[]
    >`
      SELECT c.id::int AS id, c.staff_id::int AS staff_id, st.display_name AS staff_name, st.role AS staff_role, st.active AS staff_active,
             c.card_uid, c.label, c.active, cb.display_name AS created_by_name, c.created_at,
             rb.display_name AS revoked_by_name, c.revoked_at
      FROM massage_unlock_cards c
      JOIN staff st ON st.id = c.staff_id
      JOIN staff cb ON cb.id = c.created_by
      LEFT JOIN staff rb ON rb.id = c.revoked_by
      WHERE c.store_id = ${store} AND c.active
      ORDER BY c.id DESC`,
    sql<{ id: number; displayName: string; role: string }[]>`
      SELECT s.id::int AS id, s.display_name, s.role
      FROM staff s
      WHERE s.active AND NOT s.system AND s.role NOT IN ('tablet', 'room_terminal') AND ${staffInStore(sql, store)}
      ORDER BY (s.role = 'owner') DESC, s.display_name, s.id`,
  ]);

  const cards: MassageUnlockCardRow[] = cardRows.map((r) => ({
    id: r.id,
    staffId: r.staffId,
    staffName: r.staffName,
    staffRoleLabel: ROLE_LABELS[r.staffRole as keyof typeof ROLE_LABELS] ?? r.staffRole,
    staffActive: r.staffActive,
    cardHint: maskCardUid(r.cardUid),
    label: r.label,
    active: r.active,
    createdByName: r.createdByName,
    createdAt: new Date(r.createdAt).toISOString(),
    revokedByName: r.revokedByName,
    revokedAt: r.revokedAt ? new Date(r.revokedAt).toISOString() : null,
  }));

  return {
    config,
    allGroups,
    cards,
    staffOptions: staffRows.map((s) => ({
      id: s.id,
      displayName: s.displayName,
      roleLabel: ROLE_LABELS[s.role as keyof typeof ROLE_LABELS] ?? s.role,
    })),
    canManageCards: can(actor, 'staff.manage') || can(actor, 'technician.manage') || can(actor, 'settings.manage'),
    canEditConfig: can(actor, 'settings.manage') || can(actor, 'technician.manage'),
  };
}

export async function bindMassageUnlockCard(deps: Deps, raw: unknown, ctx: OpContext): Promise<number> {
  const input = parse(BindUnlockCardInput, raw);
  const store = currentStoreId();
  let createdId = 0;
  try {
    await deps.sql.begin(async (tx) => {
      await setTxTimeouts(tx);
      await lockCardBindings(tx);
      const [staff] = await tx<{ id: number; displayName: string; active: boolean; system: boolean; role: string }[]>`
        SELECT id::int AS id, display_name, active, system, role FROM staff WHERE id = ${input.staffId} FOR SHARE`;
      if (!staff || staff.system || !staff.active) throw notFound('员工不存在或已停用');
      if (staff.role === 'tablet' || staff.role === 'room_terminal') {
        throw unprocessable('UNLOCK_CARD_DEVICE_ACCOUNT', '设备专用账号不能绑定员工权限卡');
      }
      const [tag] = await tx<{ code: string }[]>`
        SELECT code FROM hand_tags WHERE store_id = ${store} AND card_uid = ${input.cardUid} AND deleted_at IS NULL`;
      if (tag) throw conflict('CARD_IS_TAG', `这张卡已是手牌 ${tag.code} 的芯片，不能当员工权限卡`);
      const [tech] = await tx<{ techNo: string; name: string }[]>`
        SELECT tech_no, name FROM technicians WHERE store_id = ${store} AND card_uid = ${input.cardUid}`;
      if (tech) throw conflict('CARD_IS_TECH_BADGE', `这张卡已是 ${tech.techNo} 号技师 ${tech.name} 的工牌，不能当员工权限卡`);
      const [auth] = await tx<{ displayName: string }[]>`SELECT display_name FROM staff WHERE auth_card_uid = ${input.cardUid}`;
      if (auth) throw conflict('CARD_IS_AUTH', `这张卡已绑为 ${auth.displayName} 的旧权限卡，请先解绑后再用`);
      const [existing] = await tx<{ staffName: string }[]>`
        SELECT s.display_name AS staff_name FROM massage_unlock_cards c JOIN staff s ON s.id = c.staff_id
        WHERE c.store_id = ${store} AND c.card_uid = ${input.cardUid} AND c.active`;
      if (existing) throw conflict('UNLOCK_CARD_TAKEN', `这张权限卡已绑定给 ${existing.staffName}，请先停用再重新绑定`);

      const at = ctx.at ?? new Date();
      const [row] = await tx<{ id: number }[]>`
        INSERT INTO massage_unlock_cards (store_id, staff_id, card_uid, label, active, created_by, created_at)
        VALUES (${store}, ${staff.id}, ${input.cardUid}, ${input.label}, true, ${ctx.actor.id}, ${at})
        RETURNING id::int AS id`;
      createdId = row!.id;
      await writeAudit(tx, {
        staffId: ctx.actor.id,
        action: 'massage_unlock_card_saved',
        targetType: 'massage_unlock_card',
        targetId: createdId,
        detail: { staffId: staff.id, staffName: staff.displayName, cardHint: maskCardUid(input.cardUid), label: input.label },
        ip: ctx.ip,
        businessDate: await businessDate(tx, deps, at),
      });
    });
  } catch (e) {
    if (isUniqueViolation(e, 'massage_unlock_cards_store_uid_uq')) throw conflict('UNLOCK_CARD_TAKEN', '这张权限卡已在用，请先停用再重新绑定');
    throw e;
  }
  return createdId;
}

export async function revokeMassageUnlockCard(deps: Deps, id: number, ctx: OpContext): Promise<void> {
  const store = currentStoreId();
  await deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    const [card] = await tx<{ id: number; active: boolean; staffId: number; cardUid: string }[]>`
      SELECT id::int AS id, active, staff_id::int AS staff_id, card_uid FROM massage_unlock_cards
      WHERE id = ${id} AND store_id = ${store} FOR UPDATE`;
    if (!card) throw notFound('权限卡记录不存在');
    if (!card.active) return;
    const at = ctx.at ?? new Date();
    await tx`UPDATE massage_unlock_cards SET active = false, revoked_by = ${ctx.actor.id}, revoked_at = ${at} WHERE id = ${card.id}`;
    await tx`UPDATE guest_massage_unlocks SET revoked_at = ${at} WHERE card_id = ${card.id} AND used_at IS NULL AND revoked_at IS NULL`;
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'massage_unlock_card_revoked',
      targetType: 'massage_unlock_card',
      targetId: card.id,
      detail: { staffId: card.staffId, cardHint: maskCardUid(card.cardUid) },
      ip: ctx.ip,
      businessDate: await businessDate(tx, deps, at),
    });
  });
}

// ───────────────────────── 员工刷固定权限卡解锁 & 客人刷手牌校验 ─────────────────────────

const UnlockInput = z.object({ cardUid: CardUidInput });
const LockInput = z.object({ unlockToken: z.string().regex(UNLOCK_TOKEN_PATTERN, '解锁凭证格式不正确') });

export async function unlockGuestMassage(deps: Deps, bound: BoundSpace, raw: unknown, ctx: OpContext): Promise<GuestMassageUnlockView> {
  const { cardUid } = parse(UnlockInput, raw);
  const store = currentStoreId();
  const cfg = await loadGuestMassageConfig(deps.sql);
  const token = randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(token);
  let out!: GuestMassageUnlockView;

  await deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    const [card] = await tx<{ id: number; staffId: number; staffName: string; staffActive: boolean; label: string }[]>`
      SELECT c.id::int AS id, c.staff_id::int AS staff_id, s.display_name AS staff_name, s.active AS staff_active, c.label
      FROM massage_unlock_cards c JOIN staff s ON s.id = c.staff_id
      WHERE c.store_id = ${store} AND c.card_uid = ${cardUid} AND c.active`;
    if (!card) throw unprocessable('UNLOCK_CARD_UNKNOWN', '未识别为有效的员工固定权限卡：请由服务员在后台「包房终端」先绑定固定权限卡');
    if (!card.staffActive) throw unprocessable('UNLOCK_CARD_STAFF_INACTIVE', `权限卡所属员工（${card.staffName}）已停用，无法解锁`);

    const at = ctx.at ?? new Date();
    const expiresAt = new Date(at.getTime() + cfg.unlockTtlSeconds * 1000);
    // 同一台终端签发新解锁时，把旧未用解锁作废
    await tx`
      UPDATE guest_massage_unlocks SET revoked_at = ${at}
      WHERE terminal_id = ${bound.id} AND store_id = ${store} AND used_at IS NULL AND revoked_at IS NULL`;
    await tx`
      INSERT INTO guest_massage_unlocks (store_id, terminal_id, card_id, staff_id, token_hash, expires_at, created_at)
      VALUES (${store}, ${bound.id}, ${card.id}, ${card.staffId}, ${tokenHash}, ${expiresAt}, ${at})`;
    await writeAudit(tx, {
      staffId: card.staffId,
      action: 'guest_massage_unlocked',
      targetType: 'space',
      targetId: bound.spaceId,
      detail: { terminalId: bound.id, space: bound.label, cardId: card.id, cardHint: maskCardUid(cardUid), ttlSeconds: cfg.unlockTtlSeconds },
      ip: ctx.ip,
      businessDate: await businessDate(tx, deps, at),
    });
    out = {
      unlockToken: token,
      staffId: card.staffId,
      staffName: card.staffName,
      cardLabel: card.label,
      expiresAt: expiresAt.toISOString(),
      serverTime: at.toISOString(),
    };
  });
  return out;
}

export async function revokeGuestMassageUnlock(deps: Deps, bound: BoundSpace, raw: unknown): Promise<void> {
  const { unlockToken } = parse(LockInput, raw);
  const hash = sha256Hex(unlockToken);
  const store = currentStoreId();
  await deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    await tx`
      UPDATE guest_massage_unlocks SET revoked_at = now()
      WHERE token_hash = ${hash} AND terminal_id = ${bound.id} AND store_id = ${store} AND used_at IS NULL AND revoked_at IS NULL`;
  });
}

interface TagHit {
  tagId: number;
  tagCode: string;
  visitId: number;
}

async function resolveGuestTag(db: Db, uid: string): Promise<TagHit> {
  const store = currentStoreId();
  const [tag] = await db<{ id: number; code: string; locked: boolean; active: boolean }[]>`
    SELECT id::int AS id, code, locked, active FROM hand_tags WHERE store_id = ${store} AND card_uid = ${uid} AND deleted_at IS NULL`;
  if (!tag || !tag.active) throw unprocessable('SEAT_TAG_UNKNOWN', '没认出这张客人手牌：请把手牌贴近感应区再刷一次');
  if (tag.locked) throw conflict('SEAT_TAG_LOCKED', '这张手牌暂时不能下单，请联系服务员');
  const [visit] = await db<{ id: number; memberStatus: string | null }[]>`
    SELECT v.id::int AS id, m.status AS member_status FROM visits v LEFT JOIN members m ON m.id = v.member_id
    WHERE v.tag_id = ${tag.id} AND v.status = 'open' AND v.store_id = ${store}`;
  if (!visit) throw conflict('SEAT_TAG_NOT_IN_STORE', '这张手牌不在店（已结账或未发牌），请联系服务员');
  if (visit.memberStatus === 'frozen') throw conflict('SEAT_MEMBER_FROZEN', '这位会员账户已冻结，请联系服务员');
  return { tagId: tag.id, tagCode: tag.code, visitId: visit.id };
}

async function lockValidUnlock(tx: Db, bound: BoundSpace, unlockToken: string, at: Date): Promise<{ id: number; cardId: number; staffId: number; staffName: string }> {
  const hash = sha256Hex(unlockToken);
  const store = currentStoreId();
  const [u] = await tx<{ id: number; cardId: number; staffId: number; staffName: string; expiresAt: Date; usedAt: Date | null; revokedAt: Date | null }[]>`
    SELECT u.id::int AS id, u.card_id::int AS card_id, u.staff_id::int AS staff_id, s.display_name AS staff_name,
           u.expires_at, u.used_at, u.revoked_at
    FROM guest_massage_unlocks u JOIN staff s ON s.id = u.staff_id
    WHERE u.token_hash = ${hash} AND u.terminal_id = ${bound.id} AND u.store_id = ${store}
    FOR UPDATE OF u`;
  if (!u || u.revokedAt) throw conflict('UNLOCK_REQUIRED', '下单功能未解锁或已重新锁定：请先呼叫服务员刷固定权限卡解锁');
  if (u.usedAt) throw conflict('UNLOCK_EXPIRED', '本次权限卡解锁已使用：如需继续下单请员工重新刷权限卡');
  if (new Date(u.expiresAt).getTime() <= at.getTime()) throw conflict('UNLOCK_EXPIRED', '权限卡解锁已超时失效：请员工重新刷权限卡解锁');
  return { id: u.id, cardId: u.cardId, staffId: u.staffId, staffName: u.staffName };
}

export async function checkGuestMassageTag(deps: Deps, bound: BoundSpace, raw: unknown): Promise<GuestMassageTagCheck> {
  const input = parse(z.object({ cardUid: CardUidInput, unlockToken: z.string().regex(UNLOCK_TOKEN_PATTERN, '缺少有效的员工权限卡解锁凭证') }), raw);
  const store = currentStoreId();
  const [u] = await deps.sql<{ expiresAt: Date; usedAt: Date | null; revokedAt: Date | null }[]>`
    SELECT expires_at, used_at, revoked_at FROM guest_massage_unlocks
    WHERE token_hash = ${sha256Hex(input.unlockToken)} AND terminal_id = ${bound.id} AND store_id = ${store}`;
  if (!u || u.revokedAt || u.usedAt || new Date(u.expiresAt).getTime() <= Date.now()) {
    throw conflict('UNLOCK_EXPIRED', '权限卡解锁已失效，请员工重新刷固定权限卡解锁');
  }
  const hit = await resolveGuestTag(deps.sql, input.cardUid);
  return { tagHint: maskTag(hit.tagCode) };
}

// ───────────────────────── 订单读视图与方式 C 下单 ─────────────────────────

const orderSelectSql = (db: Db) => db`
  SELECT o.id::int AS id, o.client_key, o.mode, o.fulfillment, o.status,
         o.source_space_id::int AS source_space_id,
         coalesce(sp.bed_no, sp.code) AS source_code, sp.display_name AS source_display_name, sp.business_type AS source_business_type,
         o.visit_id::int AS visit_id, h.code AS tag_code,
         coalesce(nullif(m.name, ''), nullif(v.guest_label, ''), '散客') AS guest_name,
         o.technician_id::int AS tech_id, t.tech_no, coalesce(nullif(t.nickname, ''), t.name) AS tech_name,
         o.item_id::int AS item_id, i.name AS item_name, o.item_category, o.duration_minutes,
         o.amount_cents, ub.display_name AS unlocked_by_name, o.created_at,
         o.session_id::int AS session_id, o.seat_order_id::int AS seat_order_id,
         asp.code AS arranged_code, asp.display_name AS arranged_display_name,
         ab.display_name AS arranged_by_name, o.arranged_at,
         ack.display_name AS acked_by_name, o.acked_at,
         o.cancel_reason
  FROM guest_massage_orders o
  JOIN spaces sp ON sp.id = o.source_space_id
  JOIN visits v ON v.id = o.visit_id
  JOIN hand_tags h ON h.id = o.tag_id
  LEFT JOIN members m ON m.id = v.member_id
  JOIN technicians t ON t.id = o.technician_id
  JOIN service_items i ON i.id = o.item_id
  JOIN staff ub ON ub.id = o.unlocked_by
  LEFT JOIN spaces asp ON asp.id = o.arranged_space_id
  LEFT JOIN staff ab ON ab.id = o.arranged_by
  LEFT JOIN staff ack ON ack.id = o.acked_by`;

interface OrderDbRow {
  id: number;
  clientKey: string;
  mode: GuestMassageMode;
  fulfillment: 'arrange_queue' | 'dispatched';
  status: 'pending' | 'dispatched' | 'arranged' | 'cancelled';
  sourceSpaceId: number;
  sourceCode: string;
  sourceDisplayName: string;
  sourceBusinessType: string;
  visitId: number;
  tagCode: string;
  guestName: string;
  techId: number;
  techNo: string;
  techName: string;
  itemId: number;
  itemName: string;
  itemCategory: string;
  durationMinutes: number | null;
  amountCents: number;
  unlockedByName: string;
  createdAt: Date;
  sessionId: number | null;
  seatOrderId: number | null;
  arrangedCode: string | null;
  arrangedDisplayName: string | null;
  arrangedByName: string | null;
  arrangedAt: Date | null;
  ackedByName: string | null;
  ackedAt: Date | null;
  cancelReason: string;
}

const toDeskOrder = (r: OrderDbRow): GuestMassageDeskOrder => ({
  id: r.id,
  clientKey: r.clientKey,
  mode: r.mode,
  fulfillment: r.fulfillment,
  status: r.status,
  sourceSpaceId: r.sourceSpaceId,
  sourceSpaceLabel: isLobbyBusinessType(r.sourceBusinessType) ? r.sourceCode : spaceLabel(r.sourceCode, r.sourceDisplayName),
  tagHint: maskTag(r.tagCode),
  tagCode: r.tagCode,
  visitId: r.visitId,
  guestName: r.guestName,
  techId: r.techId,
  techNo: r.techNo,
  techName: r.techName,
  itemId: r.itemId,
  itemName: r.itemName,
  itemCategory: r.itemCategory,
  durationMinutes: r.durationMinutes,
  amountCents: Number(r.amountCents),
  unlockedByName: r.unlockedByName,
  createdAt: new Date(r.createdAt).toISOString(),
  seatOrderId: r.seatOrderId,
  sessionId: r.sessionId,
  arrangedSpaceLabel: r.arrangedCode ? spaceLabel(r.arrangedCode, r.arrangedDisplayName ?? '') : null,
  arrangedByName: r.arrangedByName,
  arrangedAt: r.arrangedAt ? new Date(r.arrangedAt).toISOString() : null,
  ackedByName: r.ackedByName,
  ackedAt: r.ackedAt ? new Date(r.ackedAt).toISOString() : null,
  cancelReason: r.cancelReason,
});

const toGuestOrder = (r: OrderDbRow): GuestMassageOrderView => {
  const { tagCode: _tc, visitId: _vid, guestName: _gn, seatOrderId: _so, sessionId: _sid, ...rest } = toDeskOrder(r);
  return rest;
};

async function findOrderByKey(db: Db, terminalId: number, key: string): Promise<OrderDbRow | null> {
  const [r] = await db<OrderDbRow[]>`
    ${orderSelectSql(db)}
    WHERE o.client_key = ${key} AND o.terminal_id = ${terminalId} AND o.store_id = ${currentStoreId()}`;
  return r ?? null;
}

async function loadWallTech(db: Db, techId: number) {
  const t = (await loadTechnicians(db, [techId])).get(techId);
  if (!t || !t.active || t.leftOn || t.suspendedAt || !t.listed) return null;
  const [p] = await db<{ customerVisible: boolean; hasPhoto: boolean }[]>`
    SELECT customer_visible, (photo_id IS NOT NULL OR photo2_id IS NOT NULL OR photo3_id IS NOT NULL) AS has_photo
    FROM technicians WHERE id = ${techId} AND store_id = ${currentStoreId()}`;
  return p?.customerVisible && p.hasPhoto ? t : null;
}

const PlaceOrderInput = z.object({
  clientKey: z.uuid('缺少有效的操作编号，请返回重试'),
  mode: ModeSchema,
  unlockToken: z.string('下单前需先由员工刷固定权限卡解锁').regex(UNLOCK_TOKEN_PATTERN, '权限卡解锁凭证无效，请员工重新刷权限卡'),
  cardUid: CardUidInput,
  technicianId: z.number().int().positive(),
  itemId: z.number().int().positive(),
  expectedTotal: positiveCents('参考标价'),
});

/**
 * 方式 C 统一下单入口：
 *   · 休息按摩（mode = 'lounge'）：员工权限卡解锁 + 客人刷手牌 → 同事务挂账派点钟（seat_orders + guest_massage_orders），0.5 秒推送康美；
 *   · 包房按摩（mode = 'room'）：员工权限卡解锁 + 客人刷手牌 → 写待康美排房单（guest_massage_orders, pending），0.5 秒实时推送康美「项目安排」。
 */
export async function placeGuestMassageOrder(deps: Deps, bound: BoundSpace, raw: unknown, ctx: OpContext): Promise<GuestMassageOrderView> {
  const input = parse(PlaceOrderInput, raw);
  const store = currentStoreId();

  // 原样重提优先查回（即使第一次已消费解锁凭证或客人随后结账，结果待确认重提照样返回同一单）
  const replay = await findOrderByKey(deps.sql, bound.id, input.clientKey);
  if (replay) {
    if (replay.mode !== input.mode || replay.techId !== input.technicianId || replay.itemId !== input.itemId || Number(replay.amountCents) !== input.expectedTotal) {
      throw conflict('IDEMPOTENCY_CONFLICT', '这个操作编号已用于另一笔下单，请重新选择后再刷卡');
    }
    return toGuestOrder(replay);
  }

  // 预读项目分类与时长（用于校验与快照）
  const [itemMeta] = await deps.sql<{ id: number; name: string; groupName: string; durationMinutes: number | null; active: boolean; technicianRequired: boolean; priceMode: string }[]>`
    SELECT i.id::int AS id, i.name, coalesce(g.name, nullif(btrim(i.category), ''), '其他') AS group_name,
           i.duration_minutes, i.active, i.technician_required, i.price_mode
    FROM service_items i LEFT JOIN item_room_groups g ON g.id = i.room_group_id
    WHERE i.id = ${input.itemId} AND i.dish_deleted_at IS NULL`;
  if (!itemMeta || !itemMeta.active || !itemMeta.technicianRequired || itemMeta.priceMode !== 'fixed') {
    throw unprocessable('ITEM_UNAVAILABLE', '该项目暂不可在对客屏下单，请换选其他项目');
  }

  const rules = await loadTechnicianRules(deps.sql);
  const pricedItem = (await loadPricedItems(deps.sql, [input.itemId])).get(input.itemId);
  if (!pricedItem) throw unprocessable('ITEM_UNAVAILABLE', '该项目尚未配置价目，请联系服务员');

  const canDirectDispatch = input.mode === 'lounge' && (isLobbyBusinessType(bound.businessType) || isTechnicianBusinessType(bound.businessType) || (await groupDispatchOf(deps.sql, bound.spaceId)));

  if (canDirectDispatch) {
    // ── 方式 A：休息按摩（休息大厅床位 / 可派钟空间）→ 直连挂账派钟 + 记 seat_orders + 记 guest_massage_orders + 0.5 秒推康美 ──
    const { clientKey: key, unlockToken: _tok, ...hashPayload } = input;
    const requestHash = hashRequest({ op: 'guest_massage_lounge', spaceId: bound.spaceId, ...hashPayload });
    const { PostInput, postChargesTx } = await loadBills();

    await runIdempotent(deps, { key, opType: 'bill_post', requestHash }, async (tx) => {
      const at = ctx.at ?? new Date();
      const hit = await resolveGuestTag(tx, input.cardUid);
      // 严格锁序：来访 → 账单 → 技师队列 → guest_massage_unlocks
      const visit = (await lockVisits(tx, [hit.visitId])).get(hit.visitId)!;
      assertOpen(visit);
      if (Number(visit.tagId) !== hit.tagId) throw conflict('SEAT_TAG_NOT_IN_STORE', '这张手牌刚刚换了客人，请联系服务员');
      assertBillUnlocked(visit);
      await tx`SELECT id FROM bills WHERE id = ${visit.billId} FOR UPDATE`;
      await lockQueue(tx);
      const unlock = await lockValidUnlock(tx, bound, input.unlockToken, at);

      const tech = await loadWallTech(tx, input.technicianId);
      if (!tech) throw conflict('SEAT_TECH_UNAVAILABLE', '这位技师暂不可下单，请换选其他技师');
      if (canServe(tech, pricedItem, rules.tierByGrade)) throw conflict('SEAT_TECH_UNAVAILABLE', '这位技师暂不做该项目，请重新选择');
      const today = await businessDate(tx, deps, at);
      const st = ((await statusMap(tx, today)).get(tech.id) ?? offStatus).state;
      if (st === 'off' || st === 'leave') throw conflict('SEAT_TECH_OFF', `${tech.techNo} 号技师今天休息，请换选其他技师`);
      if (st === 'rest' || (await busySessionOf(tx, tech.id)) !== null) {
        throw conflict('GUEST_MASSAGE_TECH_BUSY', `${tech.techNo} 号技师当前正在上钟或暂离，请点击「查看空闲技师」另选`);
      }

      const posted = await postChargesTx(
        tx,
        deps,
        visit.id,
        parse(PostInput, {
          clientKey: key,
          lines: [{ itemId: input.itemId, quantity: 1, technicianId: tech.id, callType: 'designated' }],
          expectedTotal: input.expectedTotal,
        }),
        { key, requestHash, backfill: null },
        ctx,
        { session: { dispatch: { startNow: false, spaceId: bound.spaceId, via: 'seat' } } },
      );
      const [line] = await tx<{ sessionId: number | null }[]>`
        SELECT session_id::int AS session_id FROM bill_lines WHERE post_key = ${key} AND session_id IS NOT NULL ORDER BY id LIMIT 1`;
      if (!line?.sessionId) throw conflict('SEAT_DISPATCH_FAILED', '未能派出钟单，请联系服务员');

      const [seatRow] = await tx<{ id: number }[]>`
        INSERT INTO seat_orders (store_id, terminal_id, space_id, visit_id, tag_id, technician_id, item_id, session_id, amount_cents, queued, client_key, created_by, created_at)
        VALUES (${store}, ${bound.id}, ${bound.spaceId}, ${visit.id}, ${hit.tagId}, ${tech.id}, ${input.itemId}, ${line.sessionId}, ${posted.total}, false, ${key}, ${ctx.actor.id}, ${at})
        RETURNING id::int AS id`;

      const [orderRow] = await tx<{ id: number }[]>`
        INSERT INTO guest_massage_orders (
          store_id, mode, fulfillment, status, terminal_id, source_space_id, visit_id, tag_id, technician_id, item_id,
          item_category, duration_minutes, amount_cents, unlocked_by, unlock_card_id, session_id, seat_order_id, client_key, created_by, created_at
        )
        VALUES (
          ${store}, 'lounge', 'dispatched', 'dispatched', ${bound.id}, ${bound.spaceId}, ${visit.id}, ${hit.tagId}, ${tech.id}, ${input.itemId},
          ${itemMeta.groupName}, ${itemMeta.durationMinutes}, ${posted.total}, ${unlock.staffId}, ${unlock.cardId}, ${line.sessionId}, ${seatRow!.id}, ${key}, ${ctx.actor.id}, ${at}
        )
        RETURNING id::int AS id`;

      await tx`UPDATE guest_massage_unlocks SET used_at = ${at} WHERE id = ${unlock.id}`;
      await writeAudit(tx, {
        staffId: unlock.staffId,
        action: 'guest_massage_order_placed',
        targetType: 'visit',
        targetId: visit.id,
        detail: {
          orderId: orderRow!.id,
          mode: 'lounge',
          fulfillment: 'dispatched',
          space: bound.label,
          tag: hit.tagCode,
          technician: `${tech.techNo} 号 ${tech.name}`,
          item: itemMeta.name,
          amount: posted.total,
          sessionId: line.sessionId,
          unlockedBy: unlock.staffName,
        },
        ip: ctx.ip,
        businessDate: today,
      });
      return visit.id;
    });

    wakeGuestMassageWatchers();
    const created = await findOrderByKey(deps.sql, bound.id, input.clientKey);
    if (!created) throw conflict('IDEMPOTENCY_CONFLICT', '该操作编号已被使用，请返回重新下单');
    return toGuestOrder(created);
  }

  // ── 方式 B：包房按摩 → 暂不扣账，记待康美排房单并 0.5 秒实时推至康美「项目安排」 ──
  try {
    await deps.sql.begin(async (tx) => {
      await setTxTimeouts(tx);
      const at = ctx.at ?? new Date();
      const hit = await resolveGuestTag(tx, input.cardUid);
      // 严格锁序：来访(FOR SHARE) → guest_massage_unlocks(FOR UPDATE)
      const [visit] = await tx<{ id: number; status: string; tagId: number }[]>`
        SELECT id::int AS id, status, tag_id::int AS tag_id FROM visits WHERE id = ${hit.visitId} FOR SHARE`;
      if (!visit || visit.status !== 'open' || visit.tagId !== hit.tagId) {
        throw conflict('SEAT_TAG_NOT_IN_STORE', '这张手牌状态刚有变化，请联系服务员');
      }
      const unlock = await lockValidUnlock(tx, bound, input.unlockToken, at);

      const tech = await loadWallTech(tx, input.technicianId);
      if (!tech) throw conflict('SEAT_TECH_UNAVAILABLE', '这位技师暂不可下单，请换选其他技师');
      if (canServe(tech, pricedItem, rules.tierByGrade)) throw conflict('SEAT_TECH_UNAVAILABLE', '这位技师暂不做该项目，请重新选择');
      const today = await businessDate(tx, deps, at);
      const st = ((await statusMap(tx, today)).get(tech.id) ?? offStatus).state;
      if (st === 'off' || st === 'leave') throw conflict('SEAT_TECH_OFF', `${tech.techNo} 号技师今天休息，请换选其他技师`);
      if (st === 'rest' || (await busySessionOf(tx, tech.id)) !== null) {
        throw conflict('GUEST_MASSAGE_TECH_BUSY', `${tech.techNo} 号技师当前正在上钟或暂离，请点击「查看空闲技师」另选`);
      }

      const base = defaultTier(pricedItem.prices);
      if (!base) throw unprocessable('ITEM_UNAVAILABLE', '该项目尚未配置价目，请联系服务员');
      const tier = tierFor(tech, pricedItem, base, rules.tierByGrade);
      const priced = priceLine(pricedItem, tier, 1, '');
      if (priced.unitPrice !== input.expectedTotal) {
        throw conflict('PRICE_CHANGED', '该项目标价刚刚调整，请刷新后核对再提交');
      }

      const [orderRow] = await tx<{ id: number }[]>`
        INSERT INTO guest_massage_orders (
          store_id, mode, fulfillment, status, terminal_id, source_space_id, visit_id, tag_id, technician_id, item_id,
          item_category, duration_minutes, amount_cents, unlocked_by, unlock_card_id, client_key, created_by, created_at
        )
        VALUES (
          ${store}, ${input.mode}, 'arrange_queue', 'pending', ${bound.id}, ${bound.spaceId}, ${visit.id}, ${hit.tagId}, ${tech.id}, ${input.itemId},
          ${itemMeta.groupName}, ${itemMeta.durationMinutes}, ${priced.unitPrice}, ${unlock.staffId}, ${unlock.cardId}, ${input.clientKey}, ${ctx.actor.id}, ${at}
        )
        RETURNING id::int AS id`;

      await tx`UPDATE guest_massage_unlocks SET used_at = ${at} WHERE id = ${unlock.id}`;
      await writeAudit(tx, {
        staffId: unlock.staffId,
        action: 'guest_massage_order_placed',
        targetType: 'visit',
        targetId: visit.id,
        detail: {
          orderId: orderRow!.id,
          mode: input.mode,
          fulfillment: 'arrange_queue',
          space: bound.label,
          tag: hit.tagCode,
          technician: `${tech.techNo} 号 ${tech.name}`,
          item: itemMeta.name,
          amount: priced.unitPrice,
          unlockedBy: unlock.staffName,
        },
        ip: ctx.ip,
        businessDate: today,
      });
    });
  } catch (e) {
    if (isUniqueViolation(e, 'guest_massage_orders_client_key_uq')) {
      const again = await findOrderByKey(deps.sql, bound.id, input.clientKey);
      if (again && again.mode === input.mode && again.techId === input.technicianId && again.itemId === input.itemId && Number(again.amountCents) === input.expectedTotal) {
        return toGuestOrder(again);
      }
      throw conflict('IDEMPOTENCY_CONFLICT', '这个操作编号已用于另一笔下单，请重新选择后再刷卡');
    }
    throw e;
  }

  wakeGuestMassageWatchers();
  const created = await findOrderByKey(deps.sql, bound.id, input.clientKey);
  if (!created) throw conflict('IDEMPOTENCY_CONFLICT', '未能查回下单结果，请联系服务员');
  return toGuestOrder(created);
}

// ───────────────────────── 康美实时推送与「项目安排」承接 ─────────────────────────

export async function liveGuestMassageOrders(db: Db): Promise<GuestMassageLivePayload> {
  const store = currentStoreId();
  const rows = await db<OrderDbRow[]>`
    ${orderSelectSql(db)}
    WHERE o.store_id = ${store}
      AND (o.status = 'pending' OR o.created_at > now() - interval '6 hours')
    ORDER BY o.id DESC
    LIMIT 60`;
  const orders = rows.map(toDeskOrder);
  const version = createHash('sha256')
    .update(JSON.stringify(orders.map((o) => [o.id, o.status, o.ackedAt, o.arrangedAt])))
    .digest('hex')
    .slice(0, 16);
  return { serverTime: new Date().toISOString(), version, orders };
}

export async function ackGuestMassageOrder(deps: Deps, id: number, ctx: OpContext): Promise<void> {
  const store = currentStoreId();
  await deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    const [row] = await tx<{ id: number; ackedAt: Date | null }[]>`
      SELECT id::int AS id, acked_at FROM guest_massage_orders WHERE id = ${id} AND store_id = ${store} FOR UPDATE`;
    if (!row) throw notFound('对客按摩单不存在');
    if (row.ackedAt) return;
    const at = ctx.at ?? new Date();
    await tx`UPDATE guest_massage_orders SET acked_by = ${ctx.actor.id}, acked_at = ${at} WHERE id = ${row.id}`;
  });
  wakeGuestMassageWatchers();
}

const ArrangedInput = z.object({
  spaceId: z.number().int().positive().nullable().default(null),
});

export async function markGuestMassageArranged(deps: Deps, id: number, raw: unknown, ctx: OpContext): Promise<void> {
  const { spaceId } = parse(ArrangedInput, raw ?? {});
  const store = currentStoreId();
  await deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    const [row] = await tx<{ id: number; status: string; visitId: number }[]>`
      SELECT id::int AS id, status, visit_id::int AS visit_id FROM guest_massage_orders WHERE id = ${id} AND store_id = ${store} FOR UPDATE`;
    if (!row) throw notFound('对客按摩单不存在');
    if (row.status === 'arranged') return;
    if (row.status !== 'pending') throw conflict('ORDER_NOT_PENDING', '这笔单当前不是「待康美排房」状态');
    const at = ctx.at ?? new Date();
    await tx`
      UPDATE guest_massage_orders
      SET status = 'arranged', arranged_space_id = ${spaceId}, arranged_by = ${ctx.actor.id}, arranged_at = ${at},
          acked_by = coalesce(acked_by, ${ctx.actor.id}), acked_at = coalesce(acked_at, ${at})
      WHERE id = ${row.id}`;
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'guest_massage_order_arranged',
      targetType: 'visit',
      targetId: row.visitId,
      detail: { orderId: row.id, arrangedSpaceId: spaceId },
      ip: ctx.ip,
      businessDate: await businessDate(tx, deps, at),
    });
  });
  wakeGuestMassageWatchers();
}

const CancelOrderInput = z.object({
  reason: z.string('请填写取消原因').trim().min(2, '取消原因至少 2 个字').max(GUEST_MASSAGE_CANCEL_REASON_MAX, `取消原因最多 ${GUEST_MASSAGE_CANCEL_REASON_MAX} 字`),
});

export async function cancelPendingGuestMassageOrder(deps: Deps, id: number, raw: unknown, ctx: OpContext): Promise<void> {
  const { reason } = parse(CancelOrderInput, raw);
  const store = currentStoreId();
  await deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    const [row] = await tx<{ id: number; status: string; visitId: number }[]>`
      SELECT id::int AS id, status, visit_id::int AS visit_id FROM guest_massage_orders WHERE id = ${id} AND store_id = ${store} FOR UPDATE`;
    if (!row) throw notFound('对客按摩单不存在');
    if (row.status === 'cancelled') return;
    if (row.status !== 'pending') throw conflict('ORDER_NOT_PENDING', '只有「待康美排房」的单才能直接取消；已派钟的单请在钟房撤销或退钟');
    const at = ctx.at ?? new Date();
    await tx`
      UPDATE guest_massage_orders
      SET status = 'cancelled', cancel_reason = ${reason}, cancelled_by = ${ctx.actor.id}, cancelled_at = ${at},
          acked_by = coalesce(acked_by, ${ctx.actor.id}), acked_at = coalesce(acked_at, ${at})
      WHERE id = ${row.id}`;
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'guest_massage_order_cancelled',
      targetType: 'visit',
      targetId: row.visitId,
      detail: { orderId: row.id, reason },
      ip: ctx.ip,
      businessDate: await businessDate(tx, deps, at),
    });
  });
  wakeGuestMassageWatchers();
}

// ───────────────────────── 路由登记 ─────────────────────────

const LiveQuery = z.object({ since: z.string().max(64).optional(), wait: z.enum(['0', '1']).optional() });

export function registerGuestMassageRoutes(app: FastifyInstance, deps: Deps) {
  const { sql } = deps;
  const terminal = guard('technician.roomTerminal');
  const boundOfReq = (req: FastifyRequest) => resolveBoundSpace(sql, req);

  // 终端侧：绑房（含客房 + 同房共绑）、目录、照片代理、员工权限卡解锁、客人刷手牌校验与方式 C 下单
  app.get('/api/room-terminal/guest-massage/rooms', { preHandler: terminal }, async (req) => bindOptions(sql, req.actor, await bindWindowOf(sql, req), { allowGuestRooms: true }));
  app.post('/api/room-terminal/guest-massage/bind', { preHandler: terminal }, async (req, reply) => bindGuestMassageDevice(deps, req, reply, req.body, ctxOf(req)));

  app.get('/api/room-terminal/guest-massage', { preHandler: terminal }, async (req) => {
    const { mode } = parse(z.object({ mode: ModeSchema.default('room') }), req.query ?? {});
    return guestMassageView(deps, await boundOfReq(req), mode);
  });

  app.get('/api/room-terminal/guest-massage/photos/:id', { preHandler: terminal }, async (req, reply) => {
    await boundOfReq(req);
    const { id } = parse(idParam, req.params);
    const [img] = await sql<{ mime: string; sizeBytes: number; data: Buffer | null; storage: 'db' | 'external'; objectKey: string | null }[]>`
      SELECT p.mime, p.size_bytes, p.data, p.storage, o.key AS object_key
      FROM technician_photos p LEFT JOIN blob_objects o ON o.id = p.object_id
      WHERE p.id = ${id} AND p.store_id = ${currentStoreId()}
        AND EXISTS (SELECT 1 FROM technicians t WHERE p.id IN (t.photo_id, t.photo2_id, t.photo3_id) AND t.store_id = ${currentStoreId()} AND t.active AND t.customer_visible)`;
    if (!img) throw notFound('照片不存在');
    const data = await readBlobBuffer(
      sql,
      deps.config,
      { storage: img.storage, data: img.data, objectKey: img.objectKey, sizeBytes: Number(img.sizeBytes) },
      { staffId: req.actor.id, via: 'technician_photo' },
    );
    reply.header('content-type', img.mime).header('cache-control', 'private, max-age=31536000, immutable');
    return reply.send(data);
  });

  app.post('/api/room-terminal/guest-massage/unlock', { preHandler: terminal }, async (req) => unlockGuestMassage(deps, await boundOfReq(req), req.body, ctxOf(req)));
  app.post('/api/room-terminal/guest-massage/lock', { preHandler: terminal }, async (req) => {
    await revokeGuestMassageUnlock(deps, await boundOfReq(req), req.body);
    return { ok: true };
  });
  app.post('/api/room-terminal/guest-massage/tag', { preHandler: terminal }, async (req) => checkGuestMassageTag(deps, await boundOfReq(req), req.body));
  app.post('/api/room-terminal/guest-massage/orders', { preHandler: terminal }, async (req) => placeGuestMassageOrder(deps, await boundOfReq(req), req.body, ctxOf(req)));
  app.get('/api/room-terminal/guest-massage/orders/:key', { preHandler: terminal }, async (req) => {
    const b = await boundOfReq(req);
    const { key } = parse(z.object({ key: z.uuid('操作编号不正确') }), req.params);
    const found = await findOrderByKey(sql, b.id, key);
    if (!found) throw notFound('未查到该笔下单记录');
    return toGuestOrder(found);
  });

  // 康美「项目安排」&「康美养生」：0.5 秒长轮询实时新单、知晓、已排房、取消
  const deskReaders = guardAny('room.arrange', 'room.operate', 'technician.dispatch', 'frontdesk.operate');
  const deskHandlers = guardAny('room.arrange', 'room.operate', 'technician.dispatch');

  app.get('/api/guest-massage/orders/live', { preHandler: deskReaders }, async (req, reply) => {
    const q = parse(LiveQuery, req.query ?? {});
    const deadline = Date.now() + (q.wait === '1' ? GUEST_MASSAGE_LIVE_WAIT_SECONDS * 1000 : 0);
    let gone = false;
    reply.raw.once('close', () => (gone = true));
    for (;;) {
      const live = await liveGuestMassageOrders(sql);
      const left = deadline - Date.now();
      if (live.version !== q.since || left <= 0 || gone) return live;
      await waitForGuestMassageChange(Math.min(GUEST_MASSAGE_LIVE_RECHECK_MS, left));
    }
  });

  app.post('/api/guest-massage/orders/:id/ack', { preHandler: deskReaders }, async (req) => {
    await ackGuestMassageOrder(deps, parse(idParam, req.params).id, ctxOf(req));
    return liveGuestMassageOrders(sql);
  });
  app.post('/api/guest-massage/orders/:id/arranged', { preHandler: deskHandlers }, async (req) => {
    await markGuestMassageArranged(deps, parse(idParam, req.params).id, req.body, ctxOf(req));
    return liveGuestMassageOrders(sql);
  });
  app.post('/api/guest-massage/orders/:id/cancel', { preHandler: deskHandlers }, async (req) => {
    await cancelPendingGuestMassageOrder(deps, parse(idParam, req.params).id, req.body, ctxOf(req));
    return liveGuestMassageOrders(sql);
  });

  // 后台管理：分类映射配置 + 员工固定权限卡绑定/停用
  const adminRead = guardAny('technician.dispatch', 'technician.manage', 'frontdesk.operate', 'room.operate', 'settings.manage', 'staff.manage');
  const cardManage = guardAny('staff.manage', 'technician.manage', 'settings.manage');
  const configManage = guardAny('settings.manage', 'technician.manage');

  app.get('/api/guest-massage/admin', { preHandler: adminRead }, async (req) => listGuestMassageAdmin(deps, req.actor));
  app.put('/api/guest-massage/admin/config', { preHandler: configManage }, async (req) => {
    await saveGuestMassageConfig(deps, req.body, ctxOf(req));
    return listGuestMassageAdmin(deps, req.actor);
  });
  app.post('/api/guest-massage/admin/cards', { preHandler: cardManage }, async (req) => {
    await bindMassageUnlockCard(deps, req.body, ctxOf(req));
    return listGuestMassageAdmin(deps, req.actor);
  });
  app.post('/api/guest-massage/admin/cards/:id/revoke', { preHandler: cardManage }, async (req) => {
    await revokeMassageUnlockCard(deps, parse(idParam, req.params).id, ctxOf(req));
    return listGuestMassageAdmin(deps, req.actor);
  });
}
