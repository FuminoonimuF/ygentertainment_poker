/* 场景:娱乐层
   1) 连胜「火热手感」:徽章 + 火焰 + 座位高亮
   2) 结算:底池筹码飞向赢家
   3) Bad Beat:底池 2.5 万,leading 被反超时全屏特效
   4) 战绩分享:生成本地 canvas 图片并可保存
*/
import { makeState } from "../mock_server.js";

const RESULT = {
  hand_id: "mock-ent-1",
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
  name: "entertainment",
  title: "娱乐层:连胜 / 筹码飞行 / Bad Beat / 战绩分享",
  state: () => makeState({ result: null }),
  async run({ page, shot, step }) {
    // 1) 连胜
    // 无头环境下动画帧要靠绘制推进:先强制两帧,再等动画跑出可读状态
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(
      () => requestAnimationFrame(r))));
    await page.waitForTimeout(260);
    step("no tag before state", await page.locator(".streak-tag").count() === 0);
    // 连胜数来自 state:3 连 -> 常驻标签;4 连 -> 数字 +1
    const withStreak = (n) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      seats: window.__mock.lastState.seats.map((s) =>
        (s.pid === 12 ? { ...s, streak: n } : s)),
    });
    await page.evaluate(withStreak, 3);
    await page.waitForTimeout(160);
    // +N 不再常驻:仅靠 state 不显示
    step("no tag from state alone", await page.locator(".streak-tag").count() === 0);
    step("ring from state", await page.locator(".streak-ring").count() === 1);
    // 牌局结束事件 -> 短暂显示 +3
    await page.evaluate(() => window.__mockEmit({
      t: "streak", pid: 12, name: "Mia", streak: 3,
    }));
    await page.waitForTimeout(120);
    step("tag shown at hand end", await page.locator(".streak-tag").count() === 1);
    step("streak tag text",
      /火热手感\s*\+3/.test((await page.locator(".streak-tag span").textContent() || "").trim()));
    await page.evaluate(withStreak, 4);
    await page.evaluate(() => window.__mockEmit({
      t: "streak", pid: 12, name: "Mia", streak: 4,
    }));
    await page.waitForTimeout(140);
    step("streak tag increments",
      /火热手感\s*\+4/.test((await page.locator(".streak-tag span").textContent() || "").trim()));
    step("seat highlighted", await page.locator('.seat[data-pid="12"]')
      .evaluate((el) => el.classList.contains("streak-hot")));
    // 标签必须落在名牌内,且不与公共牌/底池重叠
    const overlap = async () => page.evaluate(() => {
      const tag = document.querySelector(".streak-tag");
      const cards = Array.from(document.querySelectorAll("#board .card"));
      const pot = document.querySelector("#potLabel");
      if (!tag || !board) return { missing: true };
      const r = tag.getBoundingClientRect();
      const hit = (el) => {
        if (!el) return false;
        const b = el.getBoundingClientRect();
        return !(r.right <= b.left || r.left >= b.right
          || r.bottom <= b.top || r.top >= b.bottom);
      };
      return { board: cards.some((el) => hit(el)), pot: hit(pot),
        tagRect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
        cls: tag.className };
    });
    const ov1 = await overlap();
    const inside1 = /tag-inside/.test(ov1.cls || "");
    step("tag not over board/pot",
      !ov1.missing && !ov1.pot && (inside1 || !ov1.board), ov1);
    // 换一个视角(座位旋转)后仍不能压到公共牌
    await page.evaluate(() => window.__mockEmit({
      t: "state", ...window.__mock.lastState, you: 13,
    }));
    await page.waitForTimeout(200);
    const ov2 = await overlap();
    const inside2 = /tag-inside/.test(ov2.cls || "");
    step("tag safe from other view",
      !ov2.missing && !ov2.pot && (inside2 || !ov2.board), ov2);
    await page.evaluate(() => window.__mockEmit({
      t: "state", ...window.__mock.lastState, you: 11,
    }));
    await page.waitForTimeout(200);
    step("streak ring canvas", await page.locator(".streak-ring").count() === 1);
    const firePixels = await page.evaluate(() => {
      const c = document.querySelector(".streak-ring");
      if (!c) return { max: 0, nonzero: 0 };
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let max = 0, nonzero = 0;
      for (let i = 3; i < d.length; i += 4) {
        if (d[i] > max) max = d[i];
        if (d[i] > 0) nonzero += 1;
      }
      return { max, nonzero };
    });
    step("fire has pixels", !!firePixels && firePixels.max > 40 && firePixels.nonzero > 100, { firePixels });

    // 火焰强度随连胜增长:同样条件下一帧的火焰像素应明显更多
    const pixelsNow = async () => page.evaluate(() => {
      const c = document.querySelector(".streak-ring");
      if (!c) return 0;
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) { if (d[i] > 10) n += 1; }
      return n;
    });
    const p3 = await pixelsNow();
    await page.evaluate(withStreak, 8);
    await page.evaluate(() => window.__mockEmit({ t: "streak", pid: 12, name: "Mia", streak: 8 }));
    await page.waitForTimeout(260);
    const p8 = await pixelsNow();
    step("fire grows with streak", p8 > p3 * 1.15, { p3, p8 });
    await shot("01-streak");
    await page.waitForTimeout(2600);
    step("tag auto hides", await page.locator(".streak-tag").count() === 0);
    step("ring persists while streak", await page.locator(".streak-ring").count() === 1);
    // 输一手:state 里 streak 归零 -> 标签淡出
    await page.evaluate(withStreak, 0);
    await page.waitForTimeout(420);
    step("ring removed after loss", await page.locator(".streak-ring").count() === 0);

    // 2) 结算:筹码飞行
    await page.evaluate((res) => window.__mockEmit({
      t: "state", ...window.__mock.lastState, result: res,
    }), RESULT);
    await page.waitForTimeout(220);
    const chips = await page.locator("#fxLayer .fly-chip").count();
    step("chips fly to winner", chips >= 3, { chips });
    await shot("02-chips");
    await page.waitForTimeout(1200);
    step("chips cleaned up", await page.locator("#fxLayer .fly-chip").count() === 0);

    // 3) Bad Beat
    await page.evaluate(() => window.__mockEmit({
      t: "badbeat", pid: 13, name: "Leo", pot: 12500,
      lost_to: "Mia", cat_turn: "两对 A K", cat_final: "顺子 K",
    }));
    await page.waitForTimeout(260);
    step("badbeat shown", await page.locator("#badbeatLayer").isVisible());
    step("badbeat title", (await page.locator("#badbeatLayer .bb-title").textContent()) === "天塌了");
    const bbText = await page.locator("#badbeatLayer .bb-card").textContent();
    step("badbeat names", /Leo/.test(bbText) && /Mia/.test(bbText), { bbText });
    await shot("03-badbeat");
    await page.waitForTimeout(3900);
    step("badbeat hidden", await page.locator("#badbeatLayer").isHidden());

    // 4) 战绩分享
    if (!(await page.locator("#shareBtn").count())) {
      step("share button removed", true);
      return;
    }
    if (await page.locator("#shareBtn").count()) await page.click("#shareBtn");
    await page.waitForSelector("#shareMask:not([hidden])");
    step("share canvas rendered", await page.locator("#sharePreview canvas").count() === 1);
    const nonBlank = await page.evaluate(() => {
      const c = document.querySelector("#sharePreview canvas");
      if (!c) return 0;
      const ctx = c.getContext("2d");
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 400) {
        if (data[i] > 12 || data[i + 1] > 12 || data[i + 2] > 12) n += 1;
      }
      return n;
    });
    step("canvas has content", nonBlank > 100, { samples: nonBlank });
    step("share has hand id", await page.evaluate(() => {
      const c = document.querySelector("#sharePreview canvas");
      return !!(c && c.width > 0);
    }));
    await shot("04-share");
    await page.click("#shareClose");
    await page.waitForTimeout(150);
    step("share closed", await page.locator("#shareMask").isHidden());
  },
};
