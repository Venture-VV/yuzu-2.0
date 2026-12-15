// 技师手机端模块入口（docs/TECH_MOBILE.md）：供主端口 app.ts、钟房/预约挂接与员工小程序端口复用。

export { registerTechMobileRoutes } from './routes';
export { registerTechMobileAdminRoutes } from './admin';
export { notifyClockEventTx, pushBookingToTechTx } from './service';
export { loadTechMobileSettings, storeRecipientsFor } from './settings';
