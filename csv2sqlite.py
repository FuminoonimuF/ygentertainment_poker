import sqlite3
import csv
import os
from datetime import datetime

# ===================== 核心配置（根据你的路径修改） =====================
LEDGER_DIR = "/home/ubuntu/wechat_pokernow/ledger"
DB_FILE_PATH = "/home/ubuntu/wechat_pokernow/poker_ledger.db"  # 绝对路径更稳
# ======================================================================

def init_sqlite_db():
    conn = None
    try:
        conn = sqlite3.connect(DB_FILE_PATH)
        cursor = conn.cursor()
        create_table_sql = '''
        CREATE TABLE IF NOT EXISTS player_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player TEXT NOT NULL,
            session_start_at TEXT,
            session_end_at TEXT,
            buyin INTEGER NOT NULL,
            stack INTEGER NOT NULL,
            net INTEGER NOT NULL,
            datetime TEXT NOT NULL
        )
        '''
        cursor.execute(create_table_sql)
        conn.commit()
        print(f"✅ 数据库表初始化完成（{DB_FILE_PATH}）")
    except sqlite3.Error as e:
        print(f"❌ 数据库初始化失败：{e}")
        raise
    finally:
        if conn:
            conn.close()

def clear_player_records():
    conn = None
    try:
        conn = sqlite3.connect(DB_FILE_PATH)
        cursor = conn.cursor()
        cursor.execute("DELETE FROM player_records;")
        cursor.execute("DELETE FROM sqlite_sequence WHERE name='player_records';")
        conn.commit()
        print(f"✅ 已清空player_records表历史数据")
    except sqlite3.Error as e:
        print(f"❌ 清空表失败：{e}")
        raise
    finally:
        if conn:
            conn.close()

def parse_single_csv(csv_file_path):
    data_list = []
    fix_count = 0
    # ===================== 自动编码检测：GBK / UTF-8 =====================
    encodings = ['utf-8', 'gbk', 'gb2312', 'utf-8-sig', 'latin-1']
    file_content = None
    for enc in encodings:
        try:
            with open(csv_file_path, 'r', encoding=enc) as f:
                file_content = f.read()
            break
        except:
            continue
    if file_content is None:
        print(f"❌ 无法读取文件编码：{csv_file_path}")
        return []

    # 用 StringIO 模拟文件，让 csv 读取
    from io import StringIO
    csv_file = StringIO(file_content)
    # =====================================================================

    try:
        csv_reader = csv.reader(csv_file)
        header = next(csv_reader)
        header_lower = [h.strip().lower() for h in header]

        # 通过表头动态确定列索引，兼容不同版本的 CSV 结构
        def get_col_idx(name):
            for i, h in enumerate(header_lower):
                if name == h:
                    return i
            return None

        col_player = get_col_idx('player_nickname') if get_col_idx('player_nickname') is not None else get_col_idx('player')
        col_start = get_col_idx('session_start_at')
        col_end = get_col_idx('session_end_at')
        col_buyin = get_col_idx('buy_in') if get_col_idx('buy_in') is not None else get_col_idx('buyin')
        col_stack = get_col_idx('stack')
        col_net = get_col_idx('net')

        if None in (col_player, col_start, col_end, col_buyin, col_stack, col_net):
            print(f"❌ CSV表头缺少必要字段：{header}")
            return []

        for row_num, row in enumerate(csv_reader, start=2):
            if len(row) <= max(col_player, col_start, col_end, col_buyin, col_stack, col_net):
                print(f"⚠️  跳过{csv_file_path}第{row_num}行：数据不完整")
                continue

            player = row[col_player].strip().strip('"').strip()
            # 处理特殊玩家 "Rainbow"
            if player == "Rainbow":
                player = "rainbow"
            session_start_at = row[col_start].replace("T", " ").replace("Z", "").strip()
            session_end_at = row[col_end].replace("T", " ").replace("Z", "").strip() if row[col_end].strip() else ""

            buyin = int(row[col_buyin].strip()) if row[col_buyin].strip().isdigit() else 0
            stack = int(row[col_stack].strip()) if row[col_stack].strip().isdigit() else 0
            net = int(row[col_net].strip()) if row[col_net].strip().lstrip("-").isdigit() else 0

            real_stack = buyin + net
            if stack != real_stack:
                print(f"🔧 自动修正 {csv_file_path} 第{row_num}行：原stack={stack} → {real_stack}")
                stack = real_stack
                fix_count += 1

            current_datetime = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            data_list.append((player, session_start_at, session_end_at, buyin, stack, net, current_datetime))

        print(f"✅ 解析{csv_file_path}：有效数据 {len(data_list)} 条，自动修复 {fix_count} 条")
        return data_list

    except Exception as e:
        print(f"❌ 解析{csv_file_path}失败：{str(e)}")
        return []

def batch_insert_to_db(all_data):
    if not all_data:
        print("⚠️  无有效数据可插入")
        return

    conn = None
    try:
        conn = sqlite3.connect(DB_FILE_PATH)
        cursor = conn.cursor()
        insert_sql = '''
        INSERT INTO player_records 
        (player, session_start_at, session_end_at, buyin, stack, net, datetime)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        '''
        cursor.executemany(insert_sql, all_data)
        conn.commit()
        print(f"🎉 批量插入完成：共{len(all_data)}条数据")
    except sqlite3.Error as e:
        print(f"❌ 批量插入失败：{e}")
        if conn:
            conn.rollback()
        raise
    finally:
        if conn:
            conn.close()
            

def main():
    init_sqlite_db()
    if not os.path.exists(LEDGER_DIR):
        print(f"❌ ledger目录不存在：{LEDGER_DIR}")
        return

    clear_player_records()

    all_csv_files = [f for f in os.listdir(LEDGER_DIR) if f.endswith(".csv")]
    if not all_csv_files:
        print(f"⚠️  {LEDGER_DIR}目录下无CSV文件")
        return
    print(f"✅ 发现{len(all_csv_files)}个CSV文件：{all_csv_files}")

    all_data = []
    for csv_filename in all_csv_files:
        csv_file_path = os.path.join(LEDGER_DIR, csv_filename)
        single_data = parse_single_csv(csv_file_path)
        all_data.extend(single_data)

    batch_insert_to_db(all_data)

    print("\n" + "="*50)
    print("✅ 全量刷入任务完成！")
    print(f"📊 最终入库数据量：{len(all_data)}条")
    print(f"📁 涉及CSV文件：{len(all_csv_files)}个")
    print("="*50)

if __name__ == "__main__":
    main()