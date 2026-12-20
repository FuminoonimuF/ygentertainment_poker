/* 场景:底池火箭(rocket)
   服务端底池严格大于 10000 时广播一次 {t:"rocket"};同一 hand_id 只放一次。
   本场景推送两次同一手事件,断言只出现一次火箭与「底池突破 10,000!」提示。
*/
import { makeState } from "../mock_server.js";

export default {
  name: "rocket",
  title: "底池火箭:底池突破 10,000",
  state: () => makeState({ pot: 21500, hand_id: "mock-rocket-hand-1" }),
  async run({ page, shot, step }) {
    step("layer hidden at start", await page.locator("#rocketLayer").isHidden());
    await shot("01-before");

    const ev = { t: "rocket", hand_id: "mock-rocket-hand-1", pot: 11500, threshold: 10000, ts: Date.now() / 1000 };
    await page.evaluate((e) => window.__mockEmit(e), ev);
    await page.waitForTimeout(120);
    step("layer shown", await page.locator("#rocketLayer").isVisible());
    step("rocket art", await page.locator("#rocketLayer .rk-rocket img.rk-body").isVisible());
    step("flame art", await page.locator("#rocketLayer .rk-flame img").isVisible());
    const caption = await page.locator("#rocketLayer .rk-caption").textContent();
    step("caption text", /底池突破\s*10,000/.test(caption || ""), { caption });
    step("caption carries pot", await page.locator("#rocketLayer .rk-caption")
      .evaluate((e) => e.dataset.pot) === "11500");
    step("smoke puffs", await page.locator("#rocketLayer .rk-smoke").count() >= 8);
    // 起飞瞬间 scale(.55),等放大后再量尺寸
    await page.waitForTimeout(1200);
    const size = await page.locator("#rocketLayer .rk-rocket").boundingBox();
    step("rocket bigger", !!size && size.width >= 90, { width: size && Math.round(size.width) });
    step("flash layer", await page.locator("#rocketLayer .rk-flash").count() === 1);
    step("stage shaking", await page.locator("#tableStage").evaluate(
      (el) => el.classList.contains("rocket-shake")));
    const pe = await page.evaluate(() => getComputedStyle(document.querySelector("#rocketLayer")).pointerEvents);
    step("layer does not block clicks", pe === "none", { pointerEvents: pe });

    // 火箭升空中:同一手再来一次不应重复播放
    const before = await page.locator("#rocketLayer .rk-rocket").count();
    await page.evaluate((e) => window.__mockEmit(e), ev);
    await page.waitForTimeout(700);
    step("same hand not replayed", before === 1 && await page.locator("#rocketLayer .rk-rocket").count() === 1);
    const box = await page.locator("#rocketLayer .rk-rocket").boundingBox();
    step("rocket climbing", !!box);
    await shot("02-launch");

    await page.waitForTimeout(900);
    await shot("03-climb");

    // 加长后总时长约 5.2s:约 4s 时仍在飞
    await page.waitForTimeout(1000);
    step("still flying at 4s", await page.locator("#rocketLayer").isVisible());

    // 点击牌桌仍然可用(特效层不挡)
    await page.click("#throwBtn");
    await page.waitForTimeout(150);
    step("table still interactive", await page.locator("#throwWrap").isVisible());
    await page.keyboard.press("Escape");

    // 等待特效结束
    await page.waitForTimeout(2600);
    step("layer hidden after", await page.locator("#rocketLayer").isHidden());
    step("shake cleared", await page.locator("#tableStage").evaluate(
      (el) => !el.classList.contains("rocket-shake")));
    await shot("04-after");
  },
};
