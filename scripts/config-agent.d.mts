// scripts/config-agent.mjs 的类型（e2e/flow-probe/agent*.ts 引它）
export interface BriefField {
  /** 表单里这一项的标签（正则） */
  label?: string;
  /** 文本框填什么；{RUN} 换成这一次的后缀 */
  value?: string;
  /** 下拉选哪一项（正则）；不写选第一个有内容的 */
  option?: string;
  /** 不是表单项、是要点一下的选项（单选、按钮上写的字） */
  choose?: string;
}
export interface BriefTask {
  id: string;
  title: string;
  source: string;
  kind?: 'create' | 'switch';
  keywords: string[];
  needs?: string[];
  create?: string;
  fields?: BriefField[];
  save?: string;
  expect?: string;
  switch?: string;
  option?: string;
}
export interface Brief {
  role: string;
  note?: string;
  tasks: BriefTask[];
}
export interface AgentResult {
  id: string;
  title: string;
  source: string;
  outcome: string;
  path: string[];
  /** 找到时所在的页面地址与页签（给复核的会话照着去看；不进签名） */
  at?: string;
  visits: number;
  detail?: string;
  findings: string[];
  apiErrors: string[];
  ms: number;
  shot?: string;
}
export interface AgentReport {
  brief: string;
  briefHash: string;
  sha: string;
  date: string;
  run: string;
  instance: string;
  hidden: string[];
  results: AgentResult[];
}
export interface Candidate {
  path: string[];
  url: string;
  tabs: string[];
  score: number;
  order: number;
}
export const SOURCE: string;
export const HARD_VISITS: number;
export const MAX_VISITS: number;
export const OUTCOMES: string[];
export function validateBrief(brief: unknown): string[];
export function fill(s: string, run: string): string;
export function scoreText(text: string, keywords: string[]): number;
export function skipLink(text: string, href: string | null): boolean;
export function rank<T extends Candidate>(frontier: T[]): T[];
export function label(text: string): string;
export function normalize(s: string | undefined, run?: string): string;
export function signature(r: AgentResult, run?: string): string;
export function compare(a: AgentReport, b: AgentReport): { comparable: boolean; same: boolean; diffs: { id: string; a: string; b: string }[]; missing: string[]; notes: string[] };
export function needsTriage(r: AgentResult): boolean;
export function issueKey(r: AgentResult): string;
export function planSync(
  issues: { record_id: string; fields: Record<string, string> }[],
  report: AgentReport,
  today: string,
): { newIssues: Record<string, string>[]; issueUpdates: { record_id: string; fields: Record<string, string> }[]; retests: Record<string, string>[] };
export function summary(report: AgentReport): string;
