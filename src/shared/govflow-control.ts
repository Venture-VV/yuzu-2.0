export const CONTROL_ACTIONS = ['pause', 'hard', 'return', 'supplement', 'explain', 'continue', 'condition', 'uphold', 'verify', 'terminate'] as const;
export type ControlAction = (typeof CONTROL_ACTIONS)[number];
export const CONTROL_LABELS: Record<ControlAction, string> = {
  pause: '暂停并请 CFO 裁决',
  hard: '硬性拦截',
  return: '退回补正',
  supplement: '提交补正',
  explain: '追加业务说明',
  continue: '裁决继续原流程',
  condition: '附条件继续',
  uphold: '维持暂停并退回',
  verify: '复核通过并恢复',
  terminate: '终止办理',
};
export const CONTROL_STATES = {
  dispute: '等 CFO 书面裁决',
  correction: '等发起人补正',
  review: '等内控复核',
  cleared: '已恢复原流程',
  terminated: '已终止',
};
export type ControlState = keyof typeof CONTROL_STATES;
export interface ControlEvent {
  id: number;
  flowId: number;
  level: number;
  action: ControlAction;
  state: ControlState;
  actorName: string;
  reason: string;
  evidence: string;
  requirement: string;
  dueOn: string | null;
  createdAt: string;
}
export interface ControlView {
  actions: ControlAction[];
  history: ControlEvent[];
  responsible: string;
  paused: boolean;
}
export interface ProxyView {
  id: number;
  memberId: number;
  agentId: number;
  principal: string;
  agent: string;
  validFrom: string;
  validUntil: string;
  reason: string;
  revoked: boolean;
}
export interface PolicyView {
  version: string;
  entityId: number | null;
  day: string;
  specialBackfillWorkdays: number;
  description: string;
}
