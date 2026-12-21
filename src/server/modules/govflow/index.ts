// 业财法审批（govflow）的入口：别的领域只从这里引用（docs/GOVERNANCE.md 分层）。
// 各种单据的审批钩子在各自的文件加载时登记（engine.ts 的 registerHooks）：这里把它们都加载上，
// 员工小程序端口（员工小程序 1.5.0）单独起的应用一样认得每一种单据（不然审批时找不到模板）。
export { registerAdvanceRoutes, reviewErpAccount } from './advances';
import './contracts';
import './hr';
import './payments';
import './petty';
import './supply';

export { registerGovflowRoutes } from './routes';
export { registerExpenseRoutes as registerGfExpenseRoutes } from './expense';

export { runContractReminders } from './contract-tasks';
export { notifyErpReview } from './payment-controls';
export { remindPayouts } from './payment-evidence';
export { sendPettyWeekly, deptDailyQuota } from './petty';
export { assertInvoiceFree } from './petty-invoice';
export { checkPettyResubmit, checkMallPetty } from './mall-quota';
export { vendor, storeEntity, supplierTaken, buyerTaken, purchaseDeptId } from './petty-sources';
export { loadGfRules } from './rules';
