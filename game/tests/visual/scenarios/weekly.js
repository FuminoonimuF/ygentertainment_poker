import { makeState } from "../mock_server.js";

/* 周排行榜:入口按钮、弹窗渲染、本周/上周切换、空数据提示 */
export default {
  name: "weekly",
  title: "周排行榜弹窗",
  state: () => makeState({ result: null }),
  async run({ page, shot, step }) {
    step("settings entry", await page.locator("#openWeeklyBtn").count() === 1);
    await page.click("#adminBtn");
    await page.waitForSelector("#adminMask:not([hidden])");
    await page.click("#openWeeklyBtn");
    await page.waitForSelector("#weeklyMask:not([hidden])");
    await page.waitForSelector("#weeklyList .weekly-row");
    const rows = page.locator("#weeklyList .weekly-row:not(.head)");
    step("three rows", await rows.count() === 3);
    const first = await rows.nth(0).innerText();
    step("first is Mia", /Mia/.test(first) && /9/.test(first));
    const netCls = await rows.nth(0).locator(".wk-net").getAttribute("class");
    step("net colored up", /up/.test(netCls || ""));
    step("titles chips", await page.locator("#weeklyTitles .wk-chip").count() === 7);
    step("title text", /赌神/.test(await page.locator("#weeklyTitles").innerText()));
    step("title count shown", /×3/.test(await page.locator("#weeklyTitles").innerText()));
    step("pref toggle visible", await page.locator("#weeklyPref").isVisible());
    step("pref on by default", await page.locator("#weeklyPrefBox").isChecked());
    await page.uncheck("#weeklyPrefBox");
    await page.waitForTimeout(150);
    step("pref saved off", !(await page.evaluate(
      () => fetch("/game/api/title_pref").then((r) => r.json()).then((d) => d.show))));
    await page.check("#weeklyPrefBox");
    // 牌桌上的称号徽章
    await page.evaluate(() => window.__mockEmit({
      t: "state",
      ...window.__mock.lastState,
      seats: window.__mock.lastState.seats.map((s) =>
        (s.name && s.name !== "空"
          ? { ...s, titles: ["赌神", "河神", "锦鲤"] } : s)),
    }));
    await page.waitForTimeout(250);
    step("seat title badge", await page.locator(".seat-title").count() >= 1);
    // 徽章不能压到底牌/公共牌
    const overlap = await page.evaluate(() => {
      const rect = (el) => el.getBoundingClientRect();
      const hit = (a, b) => !(a.right <= b.left || a.left >= b.right
        || a.bottom <= b.top || a.top >= b.bottom);
      const badges = [...document.querySelectorAll(".seat-title")].map(rect);
      const cards = [...document.querySelectorAll(".seat .hole .card, #board .card")]
        .map(rect);
      let n = 0;
      for (const b of badges) for (const c of cards) if (hit(b, c)) n += 1;
      return { badges: badges.length, cards: cards.length, overlaps: n };
    });
    step("badge not over cards", overlap.overlaps === 0, overlap);
    step("no plus-one text",
      !/\+1/.test(await page.locator(".seat-title").first().innerText()));
    step("down colored",
      /down/.test(await rows.nth(2).locator(".wk-net").getAttribute("class") || ""));
    await page.waitForTimeout(350);   // 等弹窗完成首帧绘制再截图
    await shot("01-weekly");

    await page.click("#weeklyPrev");
    await page.waitForFunction(() => {
      const el = document.querySelector("#weeklyList");
      return el && el.textContent.includes("Zoe");
    });
    const week = await page.locator("#weeklyWeek").textContent();
    step("last week switch", /2026-W51/.test(week || ""));
    step("row badge",
      /卷王/.test(await page.locator("#weeklyList .wk-badge").first().innerText()));
    await page.waitForTimeout(250);
    await shot("02-weekly-last");

    await page.click("#weeklyClose");
    step("closed", await page.locator("#weeklyMask").getAttribute("hidden") !== null);
  },
};
