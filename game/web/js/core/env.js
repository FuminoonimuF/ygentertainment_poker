/* 运行环境:路径与 Flask 跨端口资源地址。 */
export const IN_GAME_PATH = location.pathname.startsWith("/game");
export const BASE_PATH = IN_GAME_PATH ? "/game/" : "/";
export const API_BASE = IN_GAME_PATH ? "/game" : "";

export function absFlask(url) {
  if (!url) return "";
  if (location.port === "8001") {
    return location.protocol + "//" + location.hostname + ":8787" + url;
  }
  return url;
}