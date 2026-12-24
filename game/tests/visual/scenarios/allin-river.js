/* 场景:河牌揭晓
   - 普通/单轮全下河牌:只用普通翻牌,不出现中心扩散(iris-reveal)特效
   - 发两次(跑马)的河牌:两层公共牌都使用中心扩散特效,牌背停留更久
*/
import { makeState } from "../mock_server.js";

const BOARD4 = ["Ah", "7d", "2c", "Ks"];
const BOARD5 = ["Ah", "7d", "2c", "Ks", "9h"];
const BOARD2 = ["Ah", "7d", "2c", "Ks", "Td"];

function resultOf(handId, board2 = []) {
  return {
    hand_id: handId, board: BOARD5, board2,
    pots: [{ amount: 26000, winners: [12], awards: { 12: 26000 } }],
    showdown_hands: [], win_board1: [0, 1], win_board2: [],
    showdown: true, shown: {}, pot: 26000, pre_stacks: {}, players: {},
  };
}

export default {
  name: "allin-river",
  title: "河牌揭晓:普通翻牌 vs 跑马中心扩散",
  state: () => makeState({
    board: BOARD4, board2: [], street: 3, hand_state: "betting",
    runout: false, pot: 26000, hand_id: "river-single-1",
  }),
  async run({ page, shot, step }) {
    await page.waitForFunction(
      () => document.querySelectorAll("#board .card").length >= 4, null,
      { timeout: 8000 });
    step("four cards before river", await page.locator("#board .card").count() === 4);

    /* 1) 单轮全下河牌:普通翻牌,无 iris 特效 */
    await page.evaluate((b) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      board: b,
      street: 4,
      hand_state: "idle",
      runout: true,
      settle_remaining: 6.0,
      result: {
        hand_id: "river-single-1", board: b, board2: [],
        pots: [{ amount: 26000, winners: [12], awards: { 12: 26000 } }],
        showdown_hands: [], win_board1: [], win_board2: [],
        showdown: true, shown: {}, pot: 26000, pre_stacks: {}, players: {},
      },
    }), BOARD5);
    let singleIris = false;
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(160);
      if (await page.locator("#board .card.iris-reveal").count() > 0) singleIris = true;
    }
    step("single-run river has no iris", !singleIris);
    step("five cards revealed", await page.locator("#board .card").count() === 5);
    await shot("01-single-done");

    /* 2) 发两次(跑马)河牌:中心扩散特效 */
    await page.evaluate((b) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      hand_id: "river-rit-2",
      board: b,
      board2: [],
      street: 3,
      hand_state: "betting",
      runout: false,
      two_runs: false,
      rit_common_len: 0,
      result: null,
    }), BOARD4);
    await page.waitForFunction(
      () => document.querySelectorAll("#board .card").length >= 4, null,
      { timeout: 8000 });
    await page.waitForTimeout(300);
    await page.evaluate(({ b1, b2 }) => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      hand_id: "river-rit-2",
      board: b1,
      board2: b2,
      street: 4,
      hand_state: "idle",
      runout: true,
      two_runs: true,
      rit_common_len: 4,
      settle_remaining: 6.0,
      result: {
        hand_id: "river-rit-2", board: b1, board2: b2,
        pots: [{ amount: 26000, winners: [12], awards: { 12: 26000 } }],
        showdown_hands: [], win_board1: [], win_board2: [],
        showdown: true, shown: {}, pot: 26000, pre_stacks: {}, players: {},
      },
    }), { b1: BOARD5, b2: BOARD2 });
    const revealed = await page.waitForFunction(
      () => document.querySelectorAll("#board .card.iris-reveal").length > 0,
      null, { timeout: 7000 }).then(() => true).catch(() => false);
    step("two-run river uses iris reveal", revealed);
    const dur = await page.locator("#board .card.iris-reveal").first()
      .evaluate((el) => getComputedStyle(el).animationDuration);
    step("iris reveal slower (1.6s)",
      String(dur).split(",").every((d) => d.trim() === "1.6s"), { dur });
    await shot("02-rit-iris");
    await page.waitForTimeout(900);
    await shot("02b-rit-mid");
  },
};
