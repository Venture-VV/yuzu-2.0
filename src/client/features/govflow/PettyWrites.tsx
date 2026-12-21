import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Button } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { createLocalOps, type LocalOp } from '../../lib/localOps';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';

const positive = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
function isWrite({ key, method, url, body }: Pick<LocalOp, 'key' | 'method' | 'url' | 'body'>) {
  if (method !== 'POST' || typeof key !== 'string' || !/^[a-f\d-]{36}$/i.test(key) || typeof url !== 'string' || !body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  if (key !== b.clientKey || !positive(b.storeId)) return false;
  const only = (fields: string[]) => Object.keys(b).every((k) => ['clientKey', 'storeId', ...fields].includes(k));
  if (url === '/api/gf/quota-adjust')
    return (
      only(['month', 'departmentId', 'dailyCents', 'monthlyCents', 'reason']) &&
      positive(b.departmentId) &&
      positive(b.dailyCents) &&
      positive(b.monthlyCents) &&
      typeof b.month === 'string' &&
      typeof b.reason === 'string'
    );
  const action = /^\/api\/gf\/petty\/[1-9]\d*\/(delivery|accept|invoice)$/.exec(url)?.[1];
  if (action === 'delivery')
    return only(['receiverId', 'capacity', 'advanceId', 'version']) && positive(b.receiverId) && positive(b.advanceId) && positive(b.version) && (b.capacity === 'receiver' || b.capacity === 'user');
  if (typeof b.invoiceNo !== 'string') return false;
  if (action === 'invoice') return only(['invoiceNo']);
  if (action !== 'accept' || !only(['actualCents', 'stockIn', 'invoiceNo', 'lines', 'deliveryId', 'photoImageIds']) || b.stockIn !== true || !positive(b.actualCents)) return false;
  if (!b.lines) return !b.deliveryId && !b.photoImageIds;
  return (
    positive(b.deliveryId) &&
    Array.isArray(b.photoImageIds) &&
    b.photoImageIds.every(positive) &&
    Array.isArray(b.lines) &&
    b.lines.length > 0 &&
    b.lines.every(
      (l) =>
        l &&
        positive(l.materialId) &&
        positive(l.qty) &&
        positive(l.amountCents) &&
        typeof l.unit === 'string' &&
        typeof l.directUse === 'boolean' &&
        Object.keys(l).every((k) => ['materialId', 'qty', 'amountCents', 'unit', 'directUse', 'expiresOn'].includes(k)),
    )
  );
}
const ops = createLocalOps('yuzu.gf.petty.stock.v1', { accept: isWrite });

export function usePettyWrite(docId?: number, onDone?: () => void) {
  const { staff, store } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const pending = ops
    .useOps()
    .find((op) => op.staffId === staff.id && (op.body as { storeId: number }).storeId === store.id && (docId ? op.url.startsWith(`/api/gf/petty/${docId}/`) : op.url === '/api/gf/quota-adjust'));
  const write = useMutation({
    mutationFn: (op: Omit<LocalOp, 'createdAt'>) => ops.send<{ docId?: number }>(op),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['gf'] });
      if (r.docId) navigate(`/oa/gov/${r.docId}`);
      onDone?.();
    },
  });
  const send = (action: 'delivery' | 'accept' | 'invoice' | 'adjust', body: Record<string, unknown>) => {
    if (pending || write.isPending) return;
    const key = uuid();
    const url = action === 'adjust' ? '/api/gf/quota-adjust' : `/api/gf/petty/${docId}/${action}`;
    write.mutate({ key, method: 'POST', url, body: { ...body, clientKey: key, storeId: store.id }, staffId: staff.id, summary: '零采与额度核定' });
  };
  const feedback = pending ? (
    <div role="alert" className="space-y-2 rounded-md bg-paper-2 p-3 text-[14px]">
      <p>结果待确认，请核对上次提交的内容。只能用原编号重提。</p>
      <details>
        <summary>查看原请求</summary>
        <pre className="whitespace-pre-wrap break-all text-[12px]">{JSON.stringify(pending.body, null, 2)}</pre>
      </details>
      <Button variant="secondary" loading={write.isPending} onClick={() => write.mutate(pending)}>
        原样重提
      </Button>
    </div>
  ) : write.isError ? (
    <p role="alert" className="text-[14px] text-clay">
      {errorMessage(write.error)}
    </p>
  ) : null;
  return { send, feedback, blocked: !!pending || write.isPending, busy: write.isPending };
}
