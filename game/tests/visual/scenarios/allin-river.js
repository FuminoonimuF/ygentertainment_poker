/* 场景:全下跑马的最后一张牌(river)
   - 全下后补发 turn/river;river 用 1.5s 的中心扩散动画(iris-reveal)
   - 牌背比其他街道停得更久(1.6s vs 1.0s)
   - 普通发牌路径与非全下河牌不应出现该动画
*/
import { makeState } from "../mock_server.js";

const BOARD4 = ["Ah", "7d", "2c", "Ks"];
const BOARD5 = ["Ah", "7d", "2c", "Ks", "9h"];

function stateWith(board, over) {
  return makeState({
    board,
    board2: [],
    street: board.length - 1,
    hand_state: "betting",
    runout: true,
    pot: 26000,
    ...over,
  });
}

export default {
  name: "allin-river",
  title: "全下后河牌:慢速 + 中心向外扩散",
  state: () => stateWith(BOARD4),
  async run({ page, shot, step }) {
    // 先确认 4 张公共牌已显示
    await page.waitForFunction(
      () => document.querySelectorAll("#board .card").length >= 4, null,
      { timeout: 5000 });
    step("four cards before river", await page.locator("#board .card").count() === 4);

    // 触发全下跑马补发河牌
    const t0 = Date.now();
    await page.evaluate((b) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      board: b,
      street: 4,
      runout: true,
      pot: 26000,
    }), BOARD5);

    // 河牌先以牌背出现(等 turn 翻转 → 3s → 河牌背)
    await page.waitForTimeout(2600);
    step("turn revealed", await page.locator("#board .card:not(.back)").count() >= 4);
    await shot("01-turn");

    // 河牌背出现后应多停 1.6s,再以 iris 动画翻开
    const revealed = await page.waitForFunction(() => {
      const cards = document.querySelectorAll("#board .card");
      const last = cards[cards.length - 1];
      return last && last.classList.contains("iris-reveal");
    }, null, { timeout: 12000 }).then(() => true).catch(() => false);
    step("river uses iris reveal", revealed);
    step("iris on 5th card", await page.locator("#board .card").nth(4)
      .evaluate((el) => el.classList.contains("iris-reveal")));
    const dur = await page.locator("#board .card").nth(4)
      .evaluate((el) => getComputedStyle(el).animationDuration);
    // 两条动画(遮罩 + 亮度),时长都是 1.5s
    step("river reveal slower (1.6s)",
      String(dur).split(",").every((d) => d.trim() === "1.6s"), { dur });
    const mask = await page.locator("#board .card").nth(4)
      .evaluate((el) => getComputedStyle(el).maskImage);
    step("radial mask used", /radial-gradient/.test(mask || ""),
      { mask: (mask || "").slice(0, 40) });
    // 起点在右下角(花色),向左上(点数)扩散
    const pos = await page.locator("#board .card").nth(4)
      .evaluate((el) => getComputedStyle(el).maskPosition);
    step("mask starts bottom-right", /100% 100%/.test(pos || ""), { pos });
    await shot("02-iris");
    // 扩散中段(约 0.6s)再拍一张,检查柔边与牌面显现效果
    await page.waitForTimeout(600);
    await shot("02b-iris-mid");

    // 动画结束后应补齐 5 张且不再有 iris 类
    await page.waitForTimeout(1800);
    step("five cards revealed", await page.locator("#board .card").count() === 5);
    step("iris class cleared", await page.locator("#board .card.iris-reveal").count() === 0);
    await shot("03-done");

    const total = Date.now() - t0;
    step("reveal took longer than normal", total >= 5500, { total });

    // 对照组:非全下的普通发牌不应使用 iris 动画
    await page.evaluate((b) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      hand_id: "normal-hand-2",
      board: b,
      street: 4,
      runout: false,
      pot: 900,
    }), BOARD5.slice(0, 1));
    await page.waitForTimeout(400);
    await page.evaluate((b) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      hand_id: "normal-hand-2",
      board: b,
      street: 4,
      runout: false,
      pot: 900,
    }), BOARD5);
    await page.waitForTimeout(3200);
    step("normal deal has no iris", await page.locator("#board .card.iris-reveal").count() === 0);
    step("normal deal showed 5 cards", await page.locator("#board .card").count() === 5);
  },
};
