/* 跨组件运行时状态。可变单例:所有组件通过 rt.* 读写(勿重赋值导入绑定)。 */
export const rt = {
  ws: null,
  STATE: null,
  LOBBY: null,
  ME: null,
  NAME: "",
  currentTable: null,   // 当前牌桌 ID(断线重连用)
  pendingTable: null,   // open 后自动 join 的牌桌
  inTable: false,
};