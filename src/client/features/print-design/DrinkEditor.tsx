import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DiningAdmin } from '@shared/dining';
import { drinkMeasures, measureKeys, type DrinkDetails, type DrinkCard } from '@shared/drink-card';
import { api, errorMessage } from '../../lib/api';
import { usePublication } from './PublicationGate';
import { DrinkView } from './DrinkPublicPage';
type Props = { storeId: number; dirty: { current: boolean } };
export function DrinkEditor({ storeId, dirty }: Props) {
  const list = useQuery({ queryKey: ['print-drinks', storeId], queryFn: () => api.get<DiningAdmin>('/api/admin/dining') });
  const [picked, select] = useState<number>();
  const items = list.data?.items.filter((i) => i.slot.outlet === 'water' && !i.technicianRequired) ?? [];
  const id = picked ?? items[0]?.id;
  if (!id) return <p>{list.error ? errorMessage(list.error) : list.isPending ? '读取中…' : '请先在餐饮设置添加在售水吧饮品。'}</p>;
  return (
    <div className="tp-body">
      <div className="tp-row tp-actions">
        关联饮品
        <select
          aria-label="关联饮品"
          value={id}
          onChange={(e) => {
            if (!dirty.current || window.confirm('放弃当前饮品尚未保存的修改？')) {
              dirty.current = false;
              select(Number(e.target.value));
            }
          }}
        >
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
        每款饮品共用一个码，顾客无需登录。
      </div>
      <Card key={id} id={id} storeId={storeId} dirty={dirty} />
    </div>
  );
}
function Card({ id, storeId, dirty }: Props & { id: number }) {
  const send = usePublication();
  const url = '/api/admin/dining/drinks/' + id;
  const queryKey = ['print-drink', storeId, id];
  const client = useQueryClient();
  const q = useQuery({ queryKey, queryFn: () => api.get<DrinkCard>(url), refetchOnWindowFocus: false });
  const [draft, set] = useState<DrinkCard>();
  const [message, say] = useState('');
  const [busy, lock] = useState(false);
  const current = draft ?? q.data;
  if (!current) return <p>{q.error ? errorMessage(q.error) : '读取中…'}</p>;
  const { details: d, origin, link, version } = current;
  function edit(patch: Partial<DrinkDetails>, domain = origin) {
    dirty.current = true;
    say('');
    set({ version, origin: domain, link, details: { ...d, ...patch } });
  }
  async function submit(publish: boolean) {
    if ((link || publish) && !window.confirm(publish ? '将所填资料公开给扫码顾客？' : '撤下这款饮品的资料？已印出的链接也会失效。')) return;
    lock(true);
    try {
      const next = await send<DrinkCard>(url, d.name + ' · ' + (publish ? '发布' : link ? '撤下' : '保存'), { storeId, version, publish, details: d, origin: origin.trim().replace(/\/$/, '') });
      client.setQueryData(queryKey, next);
      set(next);
      dirty.current = false;
      say(publish ? '已发布，可用下方链接核对' : '资料已保存，未公开');
    } catch (e) {
      say(errorMessage(e));
    } finally {
      lock(false);
    }
  }
  return (
    <div className="tp-cards">
      <fieldset disabled={busy}>
        <h3>饮品介绍 · {link ? '已公开' : '仅本店可见'}</h3>
        <div className="tp-pair">
          <label>
            展示名
            <input value={d.name} onChange={(e) => edit({ name: e.target.value })} />
          </label>
          <label>
            杯身配色
            <select value={d.tone} onChange={(e) => edit({ tone: e.target.value as DrinkDetails['tone'] })}>
              <option value="coconut">椰白</option>
              <option value="tea">青茶</option>
              <option value="coffee">咖啡</option>
              <option value="fruit">果橙</option>
            </select>
          </label>
        </div>
        <label>
          简介
          <textarea value={d.intro} maxLength={320} onChange={(e) => edit({ intro: e.target.value })} />
        </label>
        <h3>原料与说明</h3>
        {d.ingredients.map((v, i) => (
          <div className="tp-row" key={i}>
            {(['name', 'detail'] as const).map((key) => (
              <input
                key={key}
                aria-label={key === 'name' ? '原料名称' : '原料说明'}
                placeholder={key === 'name' ? '原料名称' : '说明'}
                value={v[key]}
                onChange={(e) => edit({ ingredients: d.ingredients.map((item, n) => (n === i ? { ...v, [key]: e.target.value } : item)) })}
              />
            ))}
            <button onClick={() => edit({ ingredients: d.ingredients.filter((_, n) => n !== i) })}>移除</button>
          </div>
        ))}
        <button disabled={d.ingredients.length >= 16} onClick={() => edit({ ingredients: [...d.ingredients, { name: '', detail: '' }] })}>
          ＋ 添加原料
        </button>
        <h3>营养及过敏原</h3>
        <small>只填已核实的资料，未填写的项目不会展示。</small>
        <label>
          对应规格及数据依据
          <input value={d.portion} onChange={(e) => edit({ portion: e.target.value })} />
        </label>
        <div className="tp-pair">
          {measureKeys.map((k) => (
            <label key={k}>
              {drinkMeasures[k].join(' / ')}
              <input type="number" min="0" value={d.measures[k] ?? ''} onChange={(e) => edit({ measures: { ...d.measures, [k]: e.target.value === '' ? undefined : Number(e.target.value) } })} />
            </label>
          ))}
        </div>
        <label>
          过敏原提示
          <input value={d.allergens} onChange={(e) => edit({ allergens: e.target.value })} />
        </label>
        <label>
          检测报告链接
          <input value={d.report} onChange={(e) => edit({ report: e.target.value })} />
        </label>
        <label>
          部署了本页的顾客端域名（HTTPS）
          <input placeholder="https://…" value={origin} onChange={(e) => edit({}, e.target.value)} />
        </label>
        <div className="tp-row">
          <button onClick={() => void submit(false)}>{link ? '撤下并保存' : '保存资料'}</button>
          <button className="tp-primary" onClick={() => void submit(true)}>
            发布扫码页
          </button>
          <span role="status">{message}</span>
        </div>
        {link && (
          <a target="_blank" rel="noreferrer" href={link}>
            {link}
          </a>
        )}
      </fieldset>
      <div>
        <DrinkView details={d} />
      </div>
    </div>
  );
}
