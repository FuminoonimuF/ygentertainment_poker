import pandas as pd
df = pd.read_csv('poker_now_log_pglDXG82e4ghW46e1wmea2D4J.csv')
hands = [e for e in df['entry'].tolist() if 'Your hand' in str(e)][:1]
if hands:
    print(f"Raw: {repr(hands[0][:50])}")
    print(f"Encoded: {hands[0][:50].encode('utf-8')}")
    print(f"Ascii replace: {hands[0][:50].encode('ascii', errors='replace').decode('ascii')}")