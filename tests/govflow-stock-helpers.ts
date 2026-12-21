import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { todayIn } from '../src/server/lib/dates';
import { api, type TestContext } from './helpers';
import type { People } from './govflow-helpers';

// 合成原打款与库存单位，照片通过收货人自己的接口上传。
export async function stockFixture(ctx: TestContext, p: People, departmentId: number, cents = 100_000) {
  const code = randomUUID().slice(0, 10);
  const funded = await api(ctx.app, ctx.owner, 'POST', '/api/erp/petty/advances', {
    clientKey: randomUUID(),
    departmentId,
    handlerId: p.ids.gf_head!,
    advanceDate: todayIn(ctx.config.timezone),
    amountCents: cents,
    method: 'cash',
    evidence: '合成凭证' + code,
  });
  expect(funded.status, JSON.stringify(funded.body)).toBe(201);
  const a = funded.body.advance;
  const [m] = await ctx.sql<{ id: number }[]>`INSERT INTO materials(code,name,inventory_unit,purchase_unit,purchase_factor_milli)
    VALUES (${code},${`合成纸${code}`},'包','箱',10000) RETURNING id`;
  return { advanceId: a!.id, materialId: m!.id };
}

export async function prepareReceipt(ctx: TestContext, p: People, docId: number, fixture: { advanceId: number; materialId: number }, cents: number, capacity = 'receiver') {
  const { body } = await api(ctx.app, p.cookies.gf_head!, 'GET', `/api/gf/docs/${docId}`);
  const assignment = { version: body.version, clientKey: randomUUID(), receiverId: p.ids.gf_clerk2, capacity, advanceId: fixture.advanceId };
  const assigned = await api(ctx.app, p.cookies.gf_head!, 'POST', `/api/gf/petty/${docId}/delivery`, assignment);
  expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
  const photo = await api(ctx.app, p.cookies.gf_clerk2!, 'POST', `/api/gf/petty/${docId}/photos`, {
    mime: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  });
  expect(photo.status, JSON.stringify(photo.body)).toBe(201);
  const payload = {
    clientKey: randomUUID(),
    actualCents: cents,
    stockIn: true,
    deliveryId: assigned.body.deliveryId,
    photoImageIds: [photo.body.id],
    lines: [{ materialId: fixture.materialId, qty: 1, unit: '包', amountCents: cents, directUse: false }],
  };
  return { payload, assignment };
}
