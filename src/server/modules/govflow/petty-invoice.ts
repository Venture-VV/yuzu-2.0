// 41。验收、后补、业财法报销、ERP 报销共用票号锁（打款行之后、进项发票/单号之前）。
import { assertNotOffsetInvoice } from '../advance-controls';
import type { Tx } from '../../db';
import { conflict, unprocessable } from '../../lib/errors';

export async function assertInvoiceFree(tx: Tx, invoiceNo: string, source: 'petty' | 'expense' | 'erp') {
  const [normalized] = await tx<{ key: string }[]>`SELECT upper(regexp_replace(normalize(${invoiceNo}::text,NFKC),'[[:space:]]','','g')) AS key`;
  const key = normalized!.key;
  if (!key || key.length > 40 || (source === 'petty' && key.length < 2)) throw unprocessable('GF_INVOICE', '请核对发票号');
  await assertNotOffsetInvoice(tx, key);
  // 存量验收没有冲抵行。对照原始 JSON，不改历史、也不占用已撤回或末轮驳回的报销。
  const [used] = await tx`SELECT 1 FROM gf_petty_offsets WHERE invoice_key=${key}
    UNION ALL SELECT 1 FROM gf_docs d WHERE d.doc_type='petty_purchase'
       AND upper(regexp_replace(normalize(d.payload#>>'{acceptance,invoiceNo}',NFKC),'[[:space:]]','','g'))=${key}
    UNION ALL SELECT 1 FROM gf_docs d WHERE ${source !== 'erp'} AND d.doc_type='expense' AND d.withdrawn_at IS NULL
       AND upper(regexp_replace(normalize(d.payload->>'invoiceNo',NFKC),'[[:space:]]','','g'))=${key}
       AND (SELECT status FROM gf_flows f WHERE f.doc_id=d.id ORDER BY f.round DESC LIMIT 1) IS DISTINCT FROM 'rejected'
    UNION ALL SELECT 1 FROM expense_claims c LEFT JOIN supplier_invoices i ON i.id=c.invoice_id
       WHERE ${source === 'petty'} AND c.status IN ('submitted','returned','confirmed') AND
        (upper(regexp_replace(normalize(c.invoice_no,NFKC),'[[:space:]]','','g'))=${key}
        OR upper(regexp_replace(normalize(i.invoice_no,NFKC),'[[:space:]]','','g'))=${key})
    LIMIT 1`;
  if (used) throw conflict('GF_DUPLICATE_CLAIM', '这张发票已用于报销或备用金冲抵，请核对原单，不能重复使用');
  return key;
}
