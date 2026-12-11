from flask import Flask, render_template, jsonify, request
import sqlite3
import os
from datetime import datetime, timedelta
from functools import wraps

app = Flask(__name__)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(BASE_DIR, "poker_ledger.db")

def get_db_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def dict_from_row(row):
    return dict(row) if row else None

def yuan(cents):
    return round(cents / 100, 2)

def to_cents(yuan_val):
    return int(float(yuan_val) * 100)

@app.route("/")
def index():
    return render_template("index.html")

@app.route("/api/summary")
def get_summary():
    try:
        conn = get_db_connection()
        c = conn.cursor()

        c.execute("SELECT COUNT(*) as total_records FROM player_records")
        total_records = c.fetchone()["total_records"]

        c.execute("SELECT COUNT(DISTINCT player) as total_players FROM player_records")
        total_players = c.fetchone()["total_players"]

        c.execute("SELECT SUM(buyin) as total_buyin FROM player_records")
        total_buyin = c.fetchone()["total_buyin"] or 0

        c.execute("SELECT SUM(stack) as total_stack FROM player_records")
        total_stack = c.fetchone()["total_stack"] or 0

        c.execute("SELECT SUM(net) as total_net FROM player_records")
        total_net = c.fetchone()["total_net"] or 0

        c.execute("SELECT MIN(datetime) as first_record FROM player_records")
        first_record = c.fetchone()["first_record"] or ""

        c.execute("SELECT MAX(datetime) as last_record FROM player_records")
        last_record = c.fetchone()["last_record"] or ""

        c.execute("""
            SELECT COUNT(DISTINCT SUBSTR(session_start_at, 1, 10)) as total_days
            FROM player_records
        """)
        total_days = c.fetchone()["total_days"] or 0

        conn.close()

        return jsonify({
            "success": True,
            "data": {
                "total_records": total_records,
                "total_players": total_players,
                "total_buyin_yuan": yuan(total_buyin),
                "total_stack_yuan": yuan(total_stack),
                "total_net_yuan": yuan(total_net),
                "total_net": total_net,
                "first_record": first_record,
                "last_record": last_record,
                "total_days": total_days
            }
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/players")
def get_players():
    try:
        conn = get_db_connection()
        c = conn.cursor()

        c.execute("""
            SELECT
                player,
                COUNT(*) as session_count,
                SUM(buyin) as total_buyin,
                SUM(stack) as total_stack,
                SUM(net) as total_net,
                MIN(session_start_at) as first_session,
                MAX(session_start_at) as last_session
            FROM player_records
            GROUP BY player
            ORDER BY total_net DESC
        """)

        rows = c.fetchall()
        conn.close()

        players = []
        for row in rows:
            player = dict(row)
            player["total_buyin_yuan"] = yuan(player["total_buyin"])
            player["total_stack_yuan"] = yuan(player["total_stack"])
            player["total_net_yuan"] = yuan(player["total_net"])

            c2 = get_db_connection()
            c2.execute("""
                SELECT COUNT(*) as win_count FROM (
                    SELECT player, SUM(net) as net_sum
                    FROM player_records
                    WHERE player = ?
                    GROUP BY SUBSTR(session_start_at, 1, 10)
                ) WHERE net_sum > 0
            """, (row["player"],))
            win_days = c2.fetchone()["win_count"]

            c2.execute("""
                SELECT COUNT(DISTINCT SUBSTR(session_start_at, 1, 10)) as total_days
                FROM player_records WHERE player = ?
            """, (row["player"],))
            total_days = c2.fetchone()["total_days"]
            c2.close()

            player["win_days"] = win_days
            player["total_days"] = total_days
            player["win_rate"] = round(win_days / total_days * 100, 1) if total_days > 0 else 0
            player["avg_net_per_session"] = round(yuan(player["total_net"]) / player["session_count"], 2) if player["session_count"] > 0 else 0

            players.append(player)

        return jsonify({"success": True, "data": players})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/player/<player_name>")
def get_player_detail(player_name):
    try:
        import urllib.parse
        decoded_name = urllib.parse.unquote(player_name)
        print(f"Looking for player: {decoded_name}")

        conn = get_db_connection()
        c = conn.cursor()

        c.execute("""
            SELECT player FROM player_records WHERE player LIKE ? LIMIT 1
        """, (decoded_name,))
        
        exists = c.fetchone()
        print(f"Player exists: {exists}")

        c.execute("""
            SELECT
                player,
                COUNT(*) as session_count,
                SUM(buyin) as total_buyin,
                SUM(stack) as total_stack,
                SUM(net) as total_net
            FROM player_records
            WHERE player = ?
            GROUP BY player
        """, (decoded_name,))

        row = c.fetchone()
        if not row:
            conn.close()
            return jsonify({"success": False, "error": f"Player '{decoded_name}' not found"})

        player = dict(row)
        player["total_buyin_yuan"] = yuan(player["total_buyin"])
        player["total_stack_yuan"] = yuan(player["total_stack"])
        player["total_net_yuan"] = yuan(player["total_net"])

        c.execute("""
            SELECT
                SUBSTR(session_start_at, 1, 10) as date,
                SUM(buyin) as daily_buyin,
                SUM(stack) as daily_stack,
                SUM(net) as daily_net,
                COUNT(*) as session_count
            FROM player_records
            WHERE player = ?
            GROUP BY date
            ORDER BY date DESC
            LIMIT 30
        """, (decoded_name,))

        daily_rows = c.fetchall()
        daily_stats = []
        cumulative = 0
        for dr in reversed(daily_rows):
            cumulative += dr["daily_net"]
            daily_stats.append({
                "date": dr["date"],
                "daily_buyin_yuan": yuan(dr["daily_buyin"]),
                "daily_net_yuan": yuan(dr["daily_net"]),
                "cumulative_net_yuan": yuan(cumulative),
                "session_count": dr["session_count"]
            })

        c.execute("""
            SELECT
                session_start_at,
                session_end_at,
                buyin,
                stack,
                net
            FROM player_records
            WHERE player = ?
            ORDER BY session_start_at DESC
            LIMIT 50
        """, (decoded_name,))

        recent_sessions = []
        for s in c.fetchall():
            recent_sessions.append({
                "session_start": s["session_start_at"],
                "session_end": s["session_end_at"],
                "buyin_yuan": yuan(s["buyin"]),
                "stack_yuan": yuan(s["stack"]),
                "net_yuan": yuan(s["net"])
            })

        conn.close()

        return jsonify({
            "success": True,
            "data": {
                "player": player,
                "daily_stats": daily_stats,
                "recent_sessions": recent_sessions
            }
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/daily")
def get_daily_stats():
    try:
        start_date = request.args.get("start_date", "")
        end_date = request.args.get("end_date", "")

        conn = get_db_connection()
        c = conn.cursor()

        query = """
            SELECT
                SUBSTR(session_start_at, 1, 10) as date,
                SUM(buyin) as total_buyin,
                SUM(stack) as total_stack,
                SUM(net) as total_net,
                COUNT(*) as session_count,
                COUNT(DISTINCT player) as player_count
            FROM player_records
        """
        params = []

        if start_date and end_date:
            query += " WHERE SUBSTR(session_start_at, 1, 10) >= ? AND SUBSTR(session_start_at, 1, 10) <= ?"
            params = [start_date, end_date]
        elif start_date:
            query += " WHERE SUBSTR(session_start_at, 1, 10) = ?"
            params = [start_date]

        query += " GROUP BY date ORDER BY date DESC"

        c.execute(query, params)
        rows = c.fetchall()
        conn.close()

        daily_stats = []
        for row in rows:
            stat = dict(row)
            stat["total_buyin_yuan"] = yuan(stat["total_buyin"])
            stat["total_stack_yuan"] = yuan(stat["total_stack"])
            stat["total_net_yuan"] = yuan(stat["total_net"])
            stat["net_per_session"] = round(yuan(stat["total_net"]) / stat["session_count"], 2) if stat["session_count"] > 0 else 0
            daily_stats.append(stat)

        return jsonify({"success": True, "data": daily_stats})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/ranking")
def get_ranking():
    try:
        rank_by = request.args.get("by", "net")

        conn = get_db_connection()
        c = conn.cursor()

        if rank_by == "net":
            c.execute("""
                SELECT player, SUM(net) as total_net, SUM(buyin) as total_buyin
                FROM player_records
                GROUP BY player
                ORDER BY total_net DESC
            """)
        elif rank_by == "buyin":
            c.execute("""
                SELECT player, SUM(net) as total_net, SUM(buyin) as total_buyin
                FROM player_records
                GROUP BY player
                ORDER BY total_buyin DESC
            """)
        elif rank_by == "winrate":
            c.execute("""
                SELECT
                    pr.player,
                    SUM(pr.net) as total_net,
                    SUM(pr.buyin) as total_buyin,
                    (
                        SELECT COUNT(*) FROM (
                            SELECT player, SUM(net) as net_sum
                            FROM player_records
                            WHERE player = pr.player
                            GROUP BY SUBSTR(session_start_at, 1, 10)
                        )
                        WHERE net_sum > 0
                    ) as win_days,
                    (
                        SELECT COUNT(DISTINCT SUBSTR(session_start_at, 1, 10))
                        FROM player_records WHERE player = pr.player
                    ) as total_days
                FROM player_records pr
                GROUP BY player
                ORDER BY CAST(win_days AS FLOAT) / NULLIF(total_days, 0) DESC
            """)
        else:
            conn.close()
            return jsonify({"success": False, "error": "Invalid rank_by parameter"})

        rows = c.fetchall()
        conn.close()

        ranking = []
        for i, row in enumerate(rows, 1):
            item = {
                "rank": i,
                "player": row["player"],
                "total_net_yuan": yuan(row["total_net"]),
                "total_buyin_yuan": yuan(row["total_buyin"]),
                "total_net": row["total_net"]
            }
            if rank_by == "winrate":
                item["win_days"] = row["win_days"]
                item["total_days"] = row["total_days"]
                item["win_rate"] = round(row["win_days"] / row["total_days"] * 100, 1) if row["total_days"] > 0 else 0
            ranking.append(item)

        return jsonify({"success": True, "data": ranking, "rank_by": rank_by})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/trend/all")
def get_all_trend():
    try:
        conn = get_db_connection()
        c = conn.cursor()

        c.execute("""
            SELECT
                player,
                SUBSTR(session_start_at, 1, 10) as date,
                SUM(net) as daily_net
            FROM player_records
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

        return jsonify({"success": True, "data": player_data})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/trend/<player_name>")
def get_player_trend(player_name):
    try:
        conn = get_db_connection()
        c = conn.cursor()

        c.execute("""
            SELECT
                SUBSTR(session_start_at, 1, 10) as date,
                SUM(net) as daily_net,
                SUM(buyin) as daily_buyin
            FROM player_records
            WHERE player = ?
            GROUP BY date
            ORDER BY date ASC
        """, (player_name,))

        rows = c.fetchall()
        conn.close()

        if not rows:
            return jsonify({"success": True, "data": []})

        trend = []
        cumulative = 0
        for row in rows:
            cumulative += row["daily_net"]
            trend.append({
                "date": row["date"],
                "daily_net_yuan": yuan(row["daily_net"]),
                "daily_buyin_yuan": yuan(row["daily_buyin"]),
                "cumulative_net_yuan": yuan(cumulative)
            })

        return jsonify({"success": True, "data": trend})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/date-range")
def get_date_range():
    try:
        conn = get_db_connection()
        c = conn.cursor()

        c.execute("SELECT MIN(SUBSTR(session_start_at, 1, 10)) as min_date FROM player_records")
        min_date = c.fetchone()["min_date"]

        c.execute("SELECT MAX(SUBSTR(session_start_at, 1, 10)) as max_date FROM player_records")
        max_date = c.fetchone()["max_date"]

        conn.close()

        return jsonify({
            "success": True,
            "data": {
                "min_date": min_date or "",
                "max_date": max_date or ""
            }
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route("/api/volatility")
def get_volatility():
    try:
        conn = get_db_connection()
        c = conn.cursor()

        c.execute("""
            SELECT
                player,
                SUM(net) as total_net,
                COUNT(*) as session_count,
                AVG(net) as avg_net,
                COUNT(DISTINCT SUBSTR(session_start_at, 1, 10)) as days_played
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
                "sharpe_ratio": round(sharpe_ratio, 3),
                "days_played": row["days_played"]
            })
        
        volatility_data.sort(key=lambda x: x["volatility"])
        conn.close()

        return jsonify({"success": True, "data": volatility_data})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)