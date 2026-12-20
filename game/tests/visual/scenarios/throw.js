/* 场景:道具互动(throw)
   1) 右上角「互动」展开底部紧凑选择栏(不遮挡公共牌),显示可用额度
   2) 先点玩家头像锁定目标 → 再选道具,应当直接投出(不再二次选人)
   3) 资料卡底部「互动」直接锁定该玩家,选道具即投
   4) Esc / × 收起;额度为 0 时道具禁用并给出提示
*/
import { makeState } from "../mock_server.js";

async function seatPoint(page, pid) {
  const box = await page.locator(`.seat[data-pid="${pid}"] .av`).boundingBox();
  if (!box) throw new Error(`seat ${pid} not found`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function sentThrows(page) {
  return page.evaluate(() => (window.__mock.sent || []).filter((m) => m && m.t === "throw"));
}

async function openBar(page, seatPoint) {
  // 竖屏(<=899)上游隐藏了顶栏互动按钮,改从玩家资料卡进入,再清掉目标
  if (await page.locator("#throwBtn").isVisible()) {
    await page.click("#throwBtn");
  } else {
    const pt = await seatPoint(page, 12);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForSelector("#playerMask:not([hidden])");
    await page.click("#playerThrow");
  }
  await page.waitForSelector("#throwWrap:not([hidden])");
  if (await page.locator("#throwTarget").isVisible()) await page.click("#throwTarget");
}

export default {
  name: "throw",
  title: "道具互动:6 种道具 / 锁定目标直投 / 额度",
  state: () => makeState(),
  async run({ page, shot, step }) {
    step("bar hidden by default", await page.locator("#throwWrap").isHidden());
    step("badge shows credits", (await page.locator("#throwBtn .throw-badge").textContent()).trim() === "3");

    const boardBox = await page.locator("#board").boundingBox();
    await openBar(page, seatPoint);
    await page.waitForTimeout(250);

    const items = await page.locator("#throwItems .throw-item").evaluateAll((els) =>
      els.map((e) => e.dataset.item));
    step("6 items in bar", items.join(",") === "tomato,egg,slipper,water,poop,cappuccino", { items });

    const barBox = await page.locator("#throwBar").boundingBox();
    step("bar in bottom bar", !!barBox && barBox.y > (boardBox.y + boardBox.height));
    step("bar no fullscreen overlay", !!barBox && barBox.height < 60,
      { height: barBox && Math.round(barBox.height) });
    const itemSizes = await page.locator("#throwItems .throw-item img").evaluateAll((els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().width)));
    // 宽屏 28px;窄屏(<=560)按响应式规则缩到 26px
    const narrow = await page.evaluate(() => window.innerWidth <= 560);
    const expectIcon = narrow ? 26 : 28;
    step(`icons ${expectIcon}px`, itemSizes.every((n) => n === expectIcon),
      { itemSizes, narrow });
    step("credits chip", (await page.locator("#throwCredits").textContent()).includes("3"));
    await shot("01-bar-open");

    // 1) 选道具 → 点玩家头像:一次投出(传统流程)
    const before = (await sentThrows(page)).length;
    await page.click('#throwItems .throw-item[data-item="poop"]');
    const mia = await seatPoint(page, 12);
    await page.mouse.click(mia.x, mia.y);
    await page.waitForTimeout(180);
    const sent = await sentThrows(page);
    step("seat pick throws selected item", sent.length === before + 1 &&
      sent[sent.length - 1].to === 12 && sent[sent.length - 1].item === "poop",
      { sent: sent.slice(-1) });
    step("bar collapsed after throw", await page.locator("#throwWrap").isHidden());
    step("badge decremented", (await page.locator("#throwBtn .throw-badge").textContent()).trim() === "2");
    await shot("02-flying");

    // 2) 远端事件:动画与飞溅
    await page.evaluate(() => window.__mockEmit({
      t: "throw", seq: 9, item: "egg", from: 13, from_name: "Leo",
      to: 11, to_name: "You", credits: 2, ts: Date.now() / 1000,
    }));
    await page.waitForTimeout(180);
    step("remote throw animates", await page.locator("#fxLayer .throw-fly").count() === 1);
    await page.waitForTimeout(420);
    step("splash shown", await page.locator("#fxLayer .throw-splash").count() === 1);
    step("target seat reacts", await page.locator('.seat[data-pid="11"]').evaluate(
      (el) => el.classList.contains("thrown")));
    await shot("03-remote-hit");
    await page.waitForTimeout(700);

    // 3) 资料卡「互动」锁定目标,选道具直接投
    await page.waitForTimeout(1600);        // 跳过前端冷却
    const leo = await seatPoint(page, 13);
    await page.mouse.click(leo.x, leo.y);
    await page.waitForSelector("#playerMask:not([hidden])");
    step("profile has interact button", await page.locator("#playerThrow").isVisible());
    await shot("04-profile");
    await page.click("#playerThrow");
    await page.waitForTimeout(200);
    step("profile -> bar with target", await page.locator("#throwWrap").isVisible()
      && await page.locator("#throwTarget").isVisible()
      && await page.locator("#playerMask").isHidden());
    const n2 = (await sentThrows(page)).length;
    await page.click('#throwItems .throw-item[data-item="water"]');
    await page.waitForTimeout(180);
    const sent2 = await sentThrows(page);
    step("profile target direct throw", sent2.length === n2 + 1 &&
      sent2[sent2.length - 1].to === 13 && sent2[sent2.length - 1].item === "water",
      { last: sent2.slice(-1) });
    await shot("05-from-profile");

    // 4) 目标可取消:资料卡锁定后点目标芯片清除,再选道具不投
    await page.waitForTimeout(1600);
    const leo2 = await seatPoint(page, 13);
    await page.mouse.click(leo2.x, leo2.y);
    await page.waitForSelector("#playerMask:not([hidden])");
    await page.click("#playerThrow");
    await page.waitForTimeout(150);
    await page.click("#throwTarget");
    await page.waitForTimeout(100);
    const n3 = (await sentThrows(page)).length;
    await page.click('#throwItems .throw-item[data-item="tomato"]');
    await page.waitForTimeout(150);
    step("cleared target does not throw", (await sentThrows(page)).length === n3);

    // 5) Esc / × 收起
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    step("Esc closes bar", await page.locator("#throwWrap").isHidden());
    await openBar(page, seatPoint);
    await page.click("#throwWrap .throw-cancel");
    await page.waitForTimeout(120);
    step("x closes bar", await page.locator("#throwWrap").isHidden());

    // 6) 额度为 0:按钮角标为 0,选择栏提示无道具
    await page.evaluate(() => window.__mockEmit({ ...window.__mock.lastState, throw_credits: 0 }));
    await page.waitForTimeout(150);
    step("badge zero", (await page.locator("#throwBtn .throw-badge").textContent()).trim() === "0");
    await openBar(page, seatPoint);
    await page.waitForTimeout(150);
    const hint = await page.locator("#throwHint").textContent();
    step("no-credit hint", /没有道具/.test(hint || ""), { hint });
    await shot("06-no-credit");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  },
};
