import sqlite3
import os
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.font_manager as fm
import numpy as np

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "poker_ledger.db")

def find_available_font():
    font_paths = fm.findSystemFonts(fontpaths=None, fontext='ttf')
    chinese_fonts = []
    
    for path in font_paths:
        try:
            font_name = fm.FontProperties(fname=path).get_name()
            if any(name in font_name.lower() for name in ['simhei', 'simkai', 'ming', 'song', 'kai', 'hei', 'yahei', 'zhon', 'noto', 'source']):
                chinese_fonts.append(path)
        except:
            pass
    
    if chinese_fonts:
        return chinese_fonts[0]
    return None

chinese_font_path = find_available_font()
if chinese_font_path:
    plt.rcParams['font.sans-serif'] = [fm.FontProperties(fname=chinese_font_path).get_name(), 'DejaVu Sans', 'Arial Unicode MS', 'SimHei', 'WenQuanYi Micro Hei']
else:
    plt.rcParams['font.sans-serif'] = ['DejaVu Sans', 'Arial Unicode MS', 'SimHei', 'WenQuanYi Micro Hei']
plt.rcParams['axes.unicode_minus'] = False

def get_db_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def yuan(cents):
    return round(cents / 100, 2)

def get_player_trend_data():
    conn = get_db_connection()
    c = conn.cursor()
    
    c.execute("""
        SELECT
            player,
            SUBSTR(session_start_at, 1, 10) as date,
            SUM(net) as daily_net
        FROM player_records
        WHERE player != 'zwx'
        GROUP BY player, date
        ORDER BY date ASC
    """)
    
    rows = c.fetchall()
    conn.close()
    
    player_data = {}
    for row in rows:
        player = row["player"]
        date = row["date"]
        net = row["daily_net"]
        if player not in player_data:
            player_data[player] = {"dates": [], "cumulative": [], "daily": []}
        player_data[player]["dates"].append(date)
        player_data[player]["daily"].append(yuan(net))
    
    for player in player_data:
        cumulative = 0
        for net in player_data[player]["daily"]:
            cumulative += net
            player_data[player]["cumulative"].append(cumulative)
    
    return player_data

def get_player_ranking():
    conn = get_db_connection()
    c = conn.cursor()
    
    c.execute("""
        SELECT player, SUM(net) as total_net, SUM(buyin) as total_buyin
        FROM player_records
        WHERE player != 'zwx'
        GROUP BY player
        ORDER BY total_net DESC
    """)
    
    rows = c.fetchall()
    conn.close()
    
    ranking = []
    for i, row in enumerate(rows, 1):
        ranking.append({
            "rank": i,
            "player": row["player"],
            "total_net_yuan": yuan(row["total_net"]),
            "total_net": row["total_net"],
            "total_buyin_yuan": yuan(row["total_buyin"])
        })
    
    return ranking

def get_volatility_data():
    conn = get_db_connection()
    c = conn.cursor()
    
    c.execute("""
        SELECT
            player,
            SUM(net) as total_net,
            COUNT(*) as session_count,
            AVG(net) as avg_net
        FROM player_records
        GROUP BY player
        HAVING session_count >= 2
    """)
    
    rows = c.fetchall()
    volatility_data = []
    
    for row in rows:
        player = row["player"]
        avg_net = row["avg_net"]
        session_count = row["session_count"]
        
        c2 = conn.cursor()
        c2.execute("SELECT net FROM player_records WHERE player = ?", (player,))
        net_values = [r[0] for r in c2.fetchall()]
        
        variance = sum((x - avg_net) ** 2 for x in net_values) / session_count
        std_dev = variance ** 0.5
        
        avg_net_yuan = yuan(avg_net)
        std_dev_yuan = yuan(std_dev)
        
        sharpe_ratio = avg_net_yuan / std_dev_yuan if std_dev_yuan != 0 else 0
        
        volatility_data.append({
            "player": player,
            "total_net_yuan": yuan(row["total_net"]),
            "total_net": row["total_net"],
            "session_count": session_count,
            "avg_net_yuan": avg_net_yuan,
            "std_dev_yuan": std_dev_yuan,
            "volatility": std_dev_yuan / abs(avg_net_yuan) * 100 if avg_net_yuan != 0 else 0,
            "sharpe_ratio": round(sharpe_ratio, 3)
        })
    
    volatility_data.sort(key=lambda x: x["volatility"])
    conn.close()
    
    return volatility_data

def get_summary():
    conn = get_db_connection()
    c = conn.cursor()
    
    c.execute("SELECT COUNT(*) as total_records FROM player_records WHERE player != 'zwx'")
    total_records = c.fetchone()["total_records"]
    
    c.execute("SELECT COUNT(DISTINCT player) as total_players FROM player_records WHERE player != 'zwx'")
    total_players = c.fetchone()["total_players"]
    
    c.execute("SELECT SUM(net) as total_net FROM player_records WHERE player != 'zwx'")
    total_net = c.fetchone()["total_net"] or 0
    
    c.execute("SELECT MIN(SUBSTR(session_start_at, 1, 10)) as first_date FROM player_records WHERE player != 'zwx'")
    first_date = c.fetchone()["first_date"] or ""
    
    c.execute("SELECT MAX(SUBSTR(session_start_at, 1, 10)) as last_date FROM player_records WHERE player != 'zwx'")
    last_date = c.fetchone()["last_date"] or ""
    
    conn.close()
    
    return {
        "total_records": total_records,
        "total_players": total_players,
        "total_net_yuan": yuan(total_net),
        "first_date": first_date,
        "last_date": last_date
    }

def generate_info_graph(output_path="poker_stats_info.png"):
    try:
        player_trend = get_player_trend_data()
        ranking = get_player_ranking()
        summary = get_summary()
        
        bg_color = '#0a1628'
        card_bg = '#16213e'
        accent_color = '#00d4ff'
        text_color = '#eaeaea'
        success_color = '#00ff88'
        danger_color = '#ff4757'
        
        fig = plt.figure(figsize=(22, 18), dpi=100, facecolor=bg_color)
        gs = fig.add_gridspec(7, 4, hspace=0.25, wspace=0.2)
        
        ax0 = fig.add_subplot(gs[0, :])
        ax0.set_facecolor(bg_color)
        title_text = "扑克战绩统计概览 | Poker Stats Overview"
        subtitle_text = "数据周期: %s ~ %s | Period" % (summary['first_date'], summary['last_date'])
        ax0.text(0.5, 0.85, title_text, fontsize=20, ha='center', color=accent_color, weight='bold')
        ax0.text(0.5, 0.65, subtitle_text, fontsize=12, ha='center', color='#aaa')
        
        summary_text = """
        总记录数: %d 条 | Total Records
        玩家数量: %d 人 | Players
        """ % (summary['total_records'], summary['total_players'])
        ax0.text(0.03, 0.5, summary_text, fontsize=13, va='center', ha='left', color=text_color)
        ax0.axis('off')
        
        ax1 = fig.add_subplot(gs[1:3, :2])
        ax1.set_facecolor(card_bg)
        ax1.set_title("玩家收益趋势图 | Player Trend Chart", fontsize=12, color=text_color, pad=10)
        ax1.set_xlabel("日期 | Date", fontsize=10, color='#aaa')
        ax1.set_ylabel("累计盈亏 (RMB)", fontsize=10, color='#aaa')
        ax1.tick_params(axis='both', colors='#aaa', labelsize=8)
        
        colors = ['#00d4ff', '#ff4757', '#00ff88', '#ffd700', '#ff6b6b', '#4ecdc4', '#a8e6cf', '#ff9ff3', '#54a0ff', '#5f27cd']
        all_dates = sorted(set([d for p in player_trend.values() for d in p['dates']]))
        
        for i, (player, data) in enumerate(player_trend.items()):
            color_idx = i % len(colors)
            values = []
            prev_value = None
            for d in all_dates:
                if d in data['dates']:
                    prev_value = data['cumulative'][data['dates'].index(d)]
                values.append(prev_value)
            ax1.plot(all_dates, values, label=player, color=colors[color_idx], linewidth=1.5)
            
            valid_values = [v for v in values if v is not None]
            if valid_values:
                max_val = max(valid_values)
                min_val = min(valid_values)
                max_idx = values.index(max_val)
                min_idx = values.index(min_val)
                
                if abs(max_val) > abs(min_val):
                    annotate_val, annotate_idx = max_val, max_idx
                else:
                    annotate_val, annotate_idx = min_val, min_idx
                
                ax1.annotate(f'{annotate_val:.0f}', 
                            (all_dates[annotate_idx], annotate_val),
                            textcoords="offset points",
                            xytext=(5, 5),
                            ha='center',
                            fontsize=8,
                            color=colors[color_idx])
        
        ax1.legend(loc='lower left', fontsize=8, facecolor=card_bg, edgecolor='none', labelcolor=text_color)
        ax1.grid(True, alpha=0.2)
        ax1.tick_params(axis='x', rotation=45)
        
        top_ranking = ranking[:10]
        ax2 = fig.add_subplot(gs[1:3, 2:])
        ax2.set_facecolor(card_bg)
        ax2.set_title("玩家盈亏排名 | Player Net Ranking", fontsize=12, color=text_color, pad=10)
        ax2.set_xlabel("总盈亏 (RMB)", fontsize=10, color='#aaa')
        ax2.tick_params(axis='x', colors='#aaa', labelsize=8)
        ax2.tick_params(axis='y', colors='#aaa', labelsize=8)
        
        ranking_yuan = [p['total_net_yuan'] for p in reversed(top_ranking)]
        min_width = 1
        bar_widths = [w if abs(w) > 0 else (1 if w >= 0 else -1) for w in ranking_yuan]
        
        bars = ax2.barh([p['player'] for p in reversed(top_ranking)], 
                        bar_widths,
                        color=[success_color if p['total_net'] >= 0 else danger_color 
                               for p in reversed(top_ranking)],
                        height=0.6)
        
        for bar, p, actual_w in zip(bars, reversed(top_ranking), ranking_yuan):
            x_pos = bar.get_width() if actual_w >= 0 else bar.get_width()
            ax2.text(x_pos + (10 if actual_w >= 0 else -10), bar.get_y() + bar.get_height()/2,
                     "%d" % p['total_net_yuan'], 
                     ha='left' if actual_w >= 0 else 'right', va='center', fontsize=8, color=text_color)
        
        ax2.grid(True, alpha=0.2)
        
        fig.subplots_adjust(left=0.03, right=0.97, top=0.96, bottom=0.04)
        plt.savefig(output_path, dpi=100, bbox_inches='tight', facecolor=bg_color)
        print("信息图已生成 | Info graph generated: %s" % os.path.abspath(output_path))
        
    except Exception as e:
        print("生成失败 | Generate failed: %s" % str(e))
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    generate_info_graph()