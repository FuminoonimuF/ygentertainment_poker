# -*- coding: utf-8 -*-
"""PokerNow 全流程数据分析 pipeline 包。

模块:
  db        — SQLite schema 与读写辅助
  fetcher   — 网络抓取(ledger + 每手日志)与本地缓存/回退
  handparse — 每手日志深度解析(牌力评估/摊牌/关键事件)
  ingest    — 数据入库(ledger → sqlite, 手牌 → sqlite, 生涯汇总)
  profiles  — 玩家形象分类、优化建议、长期演进
  charts    — 图表生成
  report    — 复盘文档 / 玩家档案 / 汇总报告生成
"""

__version__ = "1.0.0"
