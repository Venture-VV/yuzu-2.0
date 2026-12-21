// 仅用于员工入口和员工身份校验。保持独立，避免在审批引擎初始化时加载全部路由。
export const NOT_EMPLOYEE_ROLES = ['tablet', 'other_store', 'designer', 'room_terminal'];
