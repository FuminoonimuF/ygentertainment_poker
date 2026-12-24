/* 前端时长配置:读取 game/web/timing.json(或服务端下发的 state.timing) */
import { BASE_PATH } from "./env.js";

const DEFAULTS = {
  deal: {
    street_wait_ms: 1000, street_end_pause_ms: 700, flop_first_delay_ms: 1000, flop_card_interval_ms: 300,
    turn_reveal_delay_ms: 1000, river_reveal_delay_ms: 1000, flip_duration_ms: 400,
  },
  rit: {
    start_wait_ms: 2000, flop_stagger_ms: 300, back_wait_ms: 3000,
    back_hold_ms: 1000, run_gap_ms: 3000, river_to_show_ms: 3000,
    confirm_seconds: 10, confirm_timeout_choice: "once",
  },
  show: {
    default_show_seconds: 5, min_show_seconds: 5, max_show_seconds: 30,
    river_to_show_ms: 1000,
    settle_seconds: 5.0, min_next_hand_seconds: 5.0, auto_next_seconds: 5.5,
  },
  turn: {
    default_turn_seconds: 30, min_turn_seconds: 10, max_turn_seconds: 180,
    timeout_poll_ms: 500,
  },
  bot: {
    act_min_seconds: 0.7, act_max_seconds: 1.6,
    deal_lock_extra_min_seconds: 0.25, deal_lock_extra_max_seconds: 0.6,
    flop_deal_lock_seconds: 2.05, turn_river_deal_lock_seconds: 1.45,
    rit_choice_delay_seconds: 0.3, watchdog_poll_seconds: 2.0,
  },
  disconnect: { grace_seconds: 8.0 },
  interaction: {
    throw_cooldown_seconds: 1.5, throw_ttl_seconds: 30.0,
    throw_flight_ms: 460, throw_flight_reduced_ms: 120,
    throw_splash_ms: 900, throw_splash_remove_ms: 900, throw_shake_ms: 700,
    throw_cooldown_extra_ms: 30,
    rocket_show_ms: 5200, rocket_show_reduced_ms: 2200,
    rocket_min_gap_ms: 5000, rocket_fade_ms: 420,
  },
  feedback: {
    action_bubble_ms: 950, action_bubble_fade_ms: 200,
    own_type_fade_ms: 140, equity_roll_ms: 380,
    toast_default_ms: 2400, toast_short_ms: 1500,
    ws_reconnect_delay_ms: 1200, action_lock_ms: 650,
    action_lock_refresh_ms: 680, lobby_list_delay_ms: 200,
    timer_tick_ms: 250,
  },
  replayer: { step_ms: 850 },
};

function mergeTiming(src) {
  const out = {};
  for (const sec of Object.keys(DEFAULTS)) {
    out[sec] = Object.assign({}, DEFAULTS[sec], (src && src[sec]) || {});
  }
  for (const sec of Object.keys(src || {})) {
    if (!out[sec] && typeof src[sec] === "object") out[sec] = Object.assign({}, src[sec]);
  }
  return out;
}

let current = mergeTiming(null);

export function timing() { return current; }
export function tsec(section, key, fallback) {
  const sec = current[section] || {};
  const val = sec[key];
  return val === undefined || val === null ? fallback : Number(val);
}

export function setTiming(obj) {
  if (!obj || typeof obj !== "object") return current;
  current = mergeTiming(obj);
  applyCssTiming();
  return current;
}

function applyCssTiming() {
  try {
    const root = document.documentElement;
    root.style.setProperty("--flip-ms", tsec("deal", "flip_duration_ms", 400) + "ms");
    root.style.setProperty("--throw-flight-ms", tsec("interaction", "throw_flight_ms", 460) + "ms");
  } catch (e) { /* ignore */ }
}

export async function loadTiming() {
  try {
    const r = await fetch(BASE_PATH + "timing.json", { cache: "no-store" });
    if (r.ok) setTiming(await r.json());
  } catch (e) { /* keep defaults */ }
  applyCssTiming();
  return current;
}

applyCssTiming();