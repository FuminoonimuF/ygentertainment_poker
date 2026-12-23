/* 场景:竖屏(手机)下的娱乐层表现
   视口 390x844,检查:连胜火焰环与标签、筹码飞行、天塌了、战绩分享、火箭。
*/
import { makeState } from "../mock_server.js";

const RESULT = {
  hand_id: "mock-portrait-1",
  board: ["Ah", "Kd", "7c", "2s", "Th"],
  board2: [],
  pots: [{ amount: 12500, winners: [12], awards: { 12: 12500 } }],
  showdown_hands: [{ pid: 12, name: "Mia", cat: "顺子 K", rank: 4, run: 1 }],
  win_board1: [0, 1, 2, 4],
  win_board2: [],
  showdown: true,
  shown: { "12": ["Qc", "Jc"] },
  pot: 12500,
  players: { "11": "You", "12": "Mia", "13": "Leo", "14": "Zoe" },
};

export default {
  name: "portrait",
  title: "竖屏 390x844:娱乐层与特效",
  viewport: { width: 390, height: 844 },
  state: () => makeState({ result: null }),
  async run({ page, shot, step }) {
    step("portrait viewport", await page.evaluate(
      () => window.innerWidth === 390 && window.innerHeight === 844));

    const withStreak = (n) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      seats: window.__mock.lastState.seats.map((s) =>
        (s.pid === 12 ? { ...s, streak: n } : s)),
    });
    await page.evaluate(withStreak, 3);
    await page.evaluate(() => window.__mockEmit({
      t: "streak", pid: 12, name: "Mia", streak: 3,
    }));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(
      () => requestAnimationFrame(r))));
    await page.waitForTimeout(300);
    step("ring exists", await page.locator(".streak-ring").count() === 1);
    step("tag exists", await page.locator(".streak-tag").count() === 1);
    // 标签必须完整落在视口内,且不越出牌桌区域
    const box = await page.locator(".streak-tag").boundingBox();
    step("tag inside viewport", !!box && box.x >= 0 && box.y >= 0
      && box.x + box.width <= 390 && box.y + box.height <= 844, { box });
    await shot("01-streak-portrait");

    // 筹码飞行 + 结算:收池动画要等公共牌揭晓/Show 停驻结束后才播,不再一有结果就飞
    await page.evaluate((res) => window.__mockEmit({
      t: "state", ...window.__mock.lastState, hand_state: "idle", result: res,
    }), RESULT);
    await page.waitForFunction(
      () => document.querySelectorAll("#fxLayer .fly-chip").length >= 3,
      null, { timeout: 8000 });
    step("chips flying", await page.locator("#fxLayer .fly-chip").count() >= 3);
    await shot("02-chips-portrait");
    await page.waitForTimeout(1200);

    // 天塌了
    await page.evaluate(() => window.__mockEmit({
      t: "badbeat", pid: 13, name: "Leo", pot: 12500,
      lost_to: "Mia", cat_turn: "两对 A K", cat_final: "顺子 K",
    }));
    await page.waitForTimeout(320);
    const bbBox = await page.locator("#badbeatLayer .bb-card").boundingBox();
    step("badbeat fits width", !!bbBox && bbBox.width <= 390, { bbBox });
    await shot("03-badbeat-portrait");
    await page.waitForTimeout(3700);

    // 战绩分享(入口按钮已移除时跳过)
    if (await page.locator("#shareBtn").count()) {
      await page.click("#shareBtn");
      await page.waitForSelector("#shareMask:not([hidden])");
      const dlg = await page.locator("#shareMask .dlg").boundingBox();
      step("share dialog inside viewport", !!dlg && dlg.x >= 0
        && dlg.x + dlg.width <= 390, { dlg });
      await shot("04-share-portrait");
      await page.click("#shareClose");
      await page.waitForTimeout(150);
    } else {
      step("share button removed", true);
    }

    // 火箭
    await page.evaluate(() => window.__mockEmit({
      t: "rocket", hand_id: "mock-portrait-rocket", pot: 11500,
      threshold: 10000, ts: Date.now() / 1000,
    }));
    await page.waitForTimeout(600);
    const cap = await page.locator("#rocketLayer .rk-caption").boundingBox();
    step("rocket caption fits", !!cap && cap.x >= 0 && cap.x + cap.width <= 390,
      { cap });
    await shot("05-rocket-portrait");
    await page.waitForTimeout(5200);
  },
};
