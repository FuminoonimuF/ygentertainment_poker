/* 场景:道具互动(throw)
   1) 右上角「互动」展开底部紧凑选择栏(不遮挡公共牌)
   2) 选便便,点 Mia 头像投掷 → 本页与其他玩家都收到 {t:"throw"} 并播放动画
   3) Esc 收起;重开后用资料卡底部「互动」进入
*/
import { makeState } from "../mock_server.js";

async function seatPoint(page, pid) {
  const box = await page.locator(`.seat[data-pid="${pid}"] .av`).boundingBox();
  if (!box) throw new Error(`seat ${pid} not found`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export default {
  name: "throw",
  title: "道具互动:番茄 / 便便 / 卡布奇诺",
  state: () => makeState(),
  async run({ page, shot, step }) {
    // 选择栏默认收起
    step("bar hidden by default", await page.locator("#throwWrap").isHidden());

    // 公共牌位置(用于断言选择栏不遮挡)
    const boardBox = await page.locator("#board").boundingBox();

    await page.click("#throwBtn");
    await page.waitForSelector("#throwWrap:not([hidden])");
    await page.waitForTimeout(250);
    const items = await page.locator("#throwItems .throw-item").evaluateAll((els) =>
      els.map((e) => e.dataset.item));
    step("3 items in bar", items.join(",") === "tomato,poop,cappuccino", { items });

    const barBox = await page.locator("#throwBar").boundingBox();
    step("bar in bottom bar", !!barBox && barBox.y > (boardBox.y + boardBox.height));
    step("bar no fullscreen overlay", !!barBox && barBox.height < 60, { height: barBox && Math.round(barBox.height) });
    const itemSizes = await page.locator("#throwItems .throw-item img").evaluateAll((els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().width)));
    step("icons 28px", itemSizes.every((n) => n === 28), { itemSizes });
    step("picking hint on seats", await page.locator(".table-stage.picking .seat:not(.me)").count() >= 1);
    await shot("01-bar-open");

    // 选便便并投给 Mia(pid=12)
    await page.click('#throwItems .throw-item[data-item="poop"]');
    await page.waitForTimeout(120);
    const mia = await seatPoint(page, 12);
    await page.mouse.click(mia.x, mia.y);
    await page.waitForTimeout(160);
    step("bar collapsed after throw", await page.locator("#throwWrap").isHidden());
    const sent = await page.evaluate(() => window.__mock.sent.filter((m) => m && m.t === "throw"));
    step("sent throw message", sent.length === 1 && sent[0].item === "poop" && sent[0].to === 12, { sent });
    await shot("02-flying");

    // 模拟服务端广播:本页播放同一动画,其他玩家也会收到
    await page.evaluate(() => window.__mockEmit({
      t: "throw", seq: 1, item: "tomato", from: 13, from_name: "Leo",
      to: 11, to_name: "You", ts: Date.now() / 1000,
    }));
    await page.waitForTimeout(180);
    step("remote throw animates", await page.locator("#fxLayer .throw-fly").count() === 1);
    await page.waitForTimeout(420);
    step("splash shown", await page.locator("#fxLayer .throw-splash").count() === 1);
    step("target seat reacts", await page.locator('.seat[data-pid="11"]').evaluate((el) => el.classList.contains("thrown")));
    await shot("03-remote-hit");
    await page.waitForTimeout(700);

    // Esc 收起
    await page.click("#throwBtn");
    await page.waitForSelector("#throwWrap:not([hidden])");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    step("Esc closes bar", await page.locator("#throwWrap").isHidden());

    // × 收起
    await page.click("#throwBtn");
    await page.waitForSelector("#throwWrap:not([hidden])");
    await page.click("#throwWrap .throw-cancel");
    await page.waitForTimeout(120);
    step("x closes bar", await page.locator("#throwWrap").isHidden());

    // 资料卡底部「互动」入口
    const mia2 = await seatPoint(page, 12);
    await page.mouse.click(mia2.x, mia2.y);
    await page.waitForSelector("#playerMask:not([hidden])");
    step("profile has interact button", await page.locator("#playerThrow").isVisible());
    await shot("04-profile");
    await page.click("#playerThrow");
    await page.waitForTimeout(200);
    step("profile -> bar", await page.locator("#throwWrap").isVisible() && await page.locator("#playerMask").isHidden());
    await shot("05-from-profile");
    await page.waitForTimeout(400);
  },
};
