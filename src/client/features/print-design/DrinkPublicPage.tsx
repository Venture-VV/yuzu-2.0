import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { drinkMeasures, measureKeys, type DrinkDetails } from '@shared/drink-card';
import { TouchillLogo } from '../print/TouchillLabel';
import './drink.css';

const palette = { coconut: ['#fffdf2', '#eddaa8', '#947151'], coffee: ['#cd9463', '#713e23', '#482a1e'], fruit: ['#ffc6aa', '#ec8660', '#a94030'], tea: ['#eff1be', '#b7c887', '#486447'] };
export function DrinkView({ details: d }: { details: DrinkDetails }) {
  const [top, body, accent] = palette[d.tone];
  const numbers = measureKeys.filter((k) => d.measures[k] !== undefined);
  return (
    <article className="tp-drink">
      <header>
        <TouchillLogo />
        <span>汤崎 · 饮品手记</span>
      </header>
      <h1>{d.name}</h1>
      <p>{d.intro}</p>
      <div className="tp-picture">
        <svg viewBox="0 0 320 222" aria-label="饮品示意图">
          <ellipse cx="160" cy="202" rx="80" ry="7" fill="#201812" opacity=".07" />
          <path d="M178 58L214 9" stroke="#40574b" strokeWidth="7" />
          <path d="M95 45L111 189Q113 202 160 202T209 189L225 45Z" fill={top} stroke="#403932" strokeWidth="2.5" />
          <path d="M101 78Q125 69 157 81T219 77L207 187Q206 197 160 197T113 187Z" fill={body} />
          <ellipse cx="160" cy="45" rx="65" ry="10" fill={top} stroke="#403932" strokeWidth="2.5" />
          {[119, 142, 167, 191].map((x, i) => (
            <g key={x}>
              <circle cx={x} cy={45 + (i % 2) * 3} r={i % 2 ? 6 : 4} fill={accent} />
              <rect x={x - 5} y={92 + (i % 2) * 30} width="20" height="20" rx="5" transform={'rotate(18 ' + x + ' ' + (92 + (i % 2) * 30) + ')'} fill="#fff" opacity=".3" />
            </g>
          ))}
          <path d="M111 59L123 177" stroke="#fff" opacity=".7" strokeWidth="5" strokeLinecap="round" />
          <path
            d="M139 149Q149 143 159 149T179 149M139 156Q149 150 159 156T179 156M149 139Q144 135 150 128M160 139Q155 135 161 128M171 139Q166 135 172 128"
            fill="none"
            stroke="#fff"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
        {d.ingredients.slice(0, 3).map((v, i) => (
          <a key={i} href={'#material-' + i} className={'tp-pointer tp-p' + i}>
            {v.name}
          </a>
        ))}
      </div>
      {d.ingredients.length > 0 && (
        <section>
          <h2>杯中原料</h2>
          {d.ingredients.map((v, i) => (
            <details key={i} id={'material-' + i}>
              <summary>{v.name}</summary>
              <p>{v.detail || '已列入标准配方'}</p>
            </details>
          ))}
        </section>
      )}
      {numbers.length > 0 && (
        <section>
          <h2>营养信息</h2>
          <p>{d.portion}</p>
          <div className="tp-numbers">
            {numbers.map((k) => (
              <div key={k}>
                {drinkMeasures[k][0]}
                <strong>
                  {d.measures[k]} <small>{drinkMeasures[k][1]}</small>
                </strong>
              </div>
            ))}
          </div>
        </section>
      )}
      {d.allergens && (
        <section>
          <h2>过敏原提示</h2>
          <p>{d.allergens}</p>
        </section>
      )}
      {/^https:\/\//i.test(d.report) && (
        <a href={d.report} target="_blank" rel="noreferrer">
          查看检测报告 ↗
        </a>
      )}
      <footer>图示和资料按标准配方展示。糖度、冰量和加料以本杯实际选择为准。</footer>
    </article>
  );
}
export function DrinkPublicPage() {
  const code = useParams().code ?? '';
  const q = useQuery({
    queryKey: ['drink', code],
    queryFn: async () => {
      const r = await fetch('/api/public/drinks/' + encodeURIComponent(code), { credentials: 'omit', cache: 'no-store' });
      if (!r.ok) throw Error();
      return (await r.json()) as DrinkDetails;
    },
    retry: false,
    gcTime: 0,
  });
  return <main className="tp-public">{q.isError ? '这款饮品的资料暂未开放。' : q.data ? <DrinkView details={q.data} /> : '正在打开饮品手记…'}</main>;
}
