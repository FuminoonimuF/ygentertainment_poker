/* 场景:牌桌已不存在(服务端重启 / 房主结束)时,客户端应清掉旧牌桌并回主页。
   旧行为:只弹一个 toast,页面停在"永远不动"的旧牌桌上(看起来像机器人卡死)。
*/
import { makeState } from "../mock_server.js";

export default {
  name: "recover",
  title: "牌桌不存在 -> 自动回主页",
  state: () => makeState(),
  async run({ page, shot, step }) {
    step("in table", await page.locator("#tableView").isVisible());
    await shot("01-in-table");

    await page.evaluate(() => window.__mockEmit({ t: "error", msg: "牌桌不存在" }));
    await page.waitForTimeout(300);
    step("back to lobby", await page.locator("#lobbyView").isVisible());
    step("table hidden", await page.locator("#tableView").isHidden());
    step("url cleared", await page.evaluate(() => !location.search.includes("table=")));
    await shot("02-lobby");

    // 再看一次:已回主页后同样的错误不应再次误伤
    await page.evaluate(() => window.__mockEmit({ t: "error", msg: "牌桌已满" }));
    await page.waitForTimeout(200);
    step("still in lobby", await page.locator("#lobbyView").isVisible());
  },
};
