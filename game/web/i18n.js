/* YGEPN i18n: zh / en / ja. 通过短语替换覆盖静态与动态 UI,切换后刷新页面。 */
(function () {
  "use strict";
  const LANGS = ["zh", "en", "ja"];
  let lang = localStorage.getItem("ygepn_lang") || "zh";
  if (!LANGS.includes(lang)) lang = "zh";

  // [简体中文, English, 日本語]
  const P = [
    ["牌桌需要使用 YGEPN 看板账号登录后进入。", "Sign in with your YGEPN account to play.", "YGEPN アカウントでログインしてプレイしてください。"],
    ["座次按前一日盈亏自动排列:1 号位为 Dealer 位,顺时针至 12 号", "Seats are ordered by yesterday's profit. Seat 1 is the dealer position, clockwise to 12.", "座席は前日の損益順。1番がディーラー位置で、時計回りに12番まで。"],
    ["创建后,其他玩家打开 App 即可在主页直接看到并加入。", "Once created, other players will see it on the home page and can join.", "作成すると、他のプレイヤーはホーム画面から参加できます。"],
    ["登录并进入牌桌", "Log in and play", "ログインしてプレイ"],
    ["点击一手查看文字日志;在手牌页可切到「回放」页签查看画面。", "Tap a hand for its text log; switch to the Replay tab for the visual replay.", "ハンドをタップでテキストログ。リプレイタブで映像を表示します。"],
    ["结束后所有玩家剩余筹码自动卖出,记录本场净盈亏,牌桌关闭,所有人回到主页。", "All remaining chips will be cashed out, results recorded, and the table closed.", "全員の残りチップを精算し、結果を記録してテーブルを閉じます。"],
    ["全下后未发完公共牌。双方都同意才会发两次(每轮各分一半底池)。", "The board is incomplete after all-in. Both players must agree to run it twice.", "オールイン後、ボードが未完成です。両者同意で2回配牌します。"],
    ["选择要亮出的牌(本手结束 5 秒内有效)", "Choose a card to reveal (within 5s after the hand)", "公開するカードを選択(ハンド終了後5秒以内)"],
    ["本手结束 · 可在 5s 内 Show 底牌", "Hand over · You can Show a card for 5s", "ハンド終了 · 5秒以内にカードをShowできます"],
    ["开始 / 结束游戏在右上角。暂停后当前手结束即停;继续后自动开下一手。盲注与跑马在下一手生效;排座仅在未开始时可用。", "Start / End are at the top right. Pause stops after the current hand; Resume starts the next hand. Blinds and Run-it-twice apply from the next hand. Seating is available before the game starts.", "開始/終了は右上。一時停止は現ハンド終了後に停止し、再開で次のハンドを開始します。ブラインドとランニングは次ハンドから有効。着席変更は開始前のみ。"],
    ["手牌回放需要 YGEPN 看板账号。登录后会自动回到这手回放。", "Hand replay requires a YGEPN account. You'll return to this hand after logging in.", "ハンドリプレイにはYGEPNアカウントが必要です。ログイン後にこのハンドへ戻ります。"],
    ["至少 2 名玩家买入后可开始", "At least 2 players must buy in", "2人以上のバイインで開始できます"],
    ["点击右上角「开始」发牌", "Tap Start at the top right to deal", "右上の「開始」で配牌"],
    ["等待房主开始游戏", "Waiting for the host to start", "ホストの開始待ち"],
    ["游戏已暂停,等待房主继续", "Game paused, waiting for the host", "一時停止中。ホストの再開待ち"],
    ["游戏已暂停,点击右上角「继续」恢复", "Game paused. Tap Resume at the top right", "一時停止中。右上の「再開」で再開"],
    ["本手结束 · 可在 5s 内 Show 底牌", "Hand over · Show a card within 5s", "ハンド終了 · 5秒以内にShowできます"],
    ["本手结束", "Hand over", "ハンド終了"],
    ["即将开始下一手…", "Starting next hand…", "次のハンドを開始します…"],
    ["等待下一手…", "Waiting for next hand…", "次のハンド待ち…"],
    ["跑马确认中…", "Waiting for Run-it-twice choice…", "ランニング確認中…"],
    ["发牌中…", "Dealing…", "配牌中…"],
    ["可在 ", "You can ", "5秒以内に"],
    [" 内 Show 底牌", " Show a card", " Showできます"],
    ["等待 ", "Waiting for ", "待機中: "],
    [" 行动…", " to act…", " のアクション…"],
    [" · 可预输入"," · pre-action available"," · プリアクション可"],
    ["我的桌布", "My table felt", "マイテーブルクロス"],
    ["我的牌面","My card faces","マイカード表"],
    ["我的牌背","My card backs","マイカード裏"],
    ["经典白","Classic white","クラシック白"],
    ["暖米色","Warm cream","ウォームクリーム"],
    ["午夜","Midnight","ミッドナイト"],
    ["四色","Four-color","4色"],
    ["经典红","Classic red","クラシック赤"],
    ["海蓝","Ocean blue","オーシャンブルー"],
    ["翡翠","Emerald","エメラルド"],
    ["黑金","Black gold","ブラックゴールド"],
    ["牌面、牌背与桌布仅保存在本机,不上传服务器。","Card faces, card backs and felt are saved locally and never uploaded.","カード表・カード裏・テーブルクロスは端末にのみ保存され、アップロードされません。"],
    ["选择本地图片", "Choose local image", "ローカル画像を選択"],
    ["恢复默认", "Reset to default", "デフォルトに戻す"],
    ["桌布透明度", "Cloth transparency", "クロスの透明度"],
    ["仅自己可见;图片会压缩后保存在本机。", "Only you can see it; images are compressed and saved locally.", "自分のみ表示。画像は圧縮して端末に保存されます。"],
    ["已使用本地图片桌布(仅自己可见)", "Using a local image (only you)", "ローカル画像を使用中(自分のみ)"],
    ["已使用纯色桌布(仅自己可见)", "Using a solid color (only you)", "単色クロスを使用中(自分のみ)"],
    ["游戏设置(房主)", "Game settings (host)", "ゲーム設定(ホスト)"],
    ["单人累计买入上限", "Per-player cumulative buy-in cap", "1人累計バイイン上限"],
    ["按昨日盈亏排座", "Seat by yesterday's profit", "前日損益で着席"],
    ["+机器人(测试)", "+Bot (test)", "+ボット(テスト)"],
    ["保存游戏设置", "Save game settings", "ゲーム設定を保存"],
    ["暂停游戏", "Pause game", "ゲームを一時停止"],
    ["继续游戏", "Resume game", "ゲームを再開"],
    ["询问玩家", "Ask players", "プレイヤーに確認"],
    ["发一次", "Run once", "1回"],
    ["发两次", "Run twice", "2回"],
    ["跑马:是否发两次?", "Run it twice?", "2回配牌しますか?"],
    ["只发一次", "Run once", "1回"],
    ["同意发两次", "Run twice", "2回にする"],
    ["Show 一张底牌", "Show one card", "カードを1枚Show"],
    ["我的筹码", "My chips", "マイチップ"],
    ["当前筹码:", "Stack: ", "現在のチップ:"],
    ["累计买入:", "Total buy-in: ", "累計バイイン:"],
    ["累计卖出:", "Total cash-out: ", "累計キャッシュアウト:"],
    ["卖出(默认全部)", "Cash out (all by default)", "キャッシュアウト(既定は全額)"],
    ["确认结束", "Confirm end", "終了を確認"],
    ["结束游戏?", "End the game?", "ゲームを終了しますか?"],
    ["手牌历史", "Hand history", "ハンド履歴"],
    ["日志与回放","Log & replay","ログとリプレイ"],
    ["日志","Log","ログ"],
    ["点击一手进入回放,可在回放页切换文字日志和画面。","Tap a hand to open replay; switch between its text log and visual replay.","ハンドをタップでリプレイ。ログと映像を切り替えられます。"],
    ["牌桌列表", "Table list", "テーブル一覧"],
    ["点击牌桌加入", "Tap a table to join", "テーブルをタップして参加"],
    ["创建牌桌", "Create table", "テーブルを作成"],
    ["暂无牌桌", "No tables yet", "テーブルはありません"],
    ["请先登录", "Please log in", "ログインしてください"],
    ["登录并进入牌桌", "Log in and play", "ログインしてプレイ"],
    ["用户名", "Username", "ユーザー名"],
    ["密码", "Password", "パスワード"],
    ["未登录", "Not logged in", "未ログイン"],
    ["已登录:", "Signed in: ", "ログイン中:"],
    ["牌桌", "Table", "テーブル"],
    ["历史", "History", "履歴"],
    ["筹码", "Chips", "チップ"],
    ["设置", "Settings", "設定"],
    ["离开", "Leave", "退出"],
    ["开始", "Start", "開始"],
    ["暂停", "Pause", "一時停止"],
    ["继续", "Resume", "再開"],
    ["结束", "End", "終了"],
    ["弃牌", "Fold", "フォールド"],
    ["过牌", "Check", "チェック"],
    ["跟注", "Call", "コール"],
    ["加注", "Raise", "レイズ"],
    ["确认加注", "Confirm raise", "レイズ確定"],
    ["回放", "Replay", "リプレイ"],
    ["文字日志", "Text log", "テキストログ"],
    ["上一手", "Prev hand", "前のハンド"],
    ["下一手", "Next hand", "次のハンド"],
    ["上一步", "Prev", "前へ"],
    ["下一步", "Next", "次へ"],
    ["播放", "Play", "再生"],
    ["分享", "Share", "共有"],
    ["返回牌桌", "Back to table", "テーブルに戻る"],
    ["无法打开回放", "Cannot open replay", "リプレイを開けません"],
    ["这手牌不存在,可能已随 Beta 测试数据清理。", "This hand was not found or has been cleaned up.", "このハンドは存在しないか、削除されています。"],
    ["链接缺少牌桌或手牌 ID。", "The link is missing a table or hand ID.", "リンクにテーブルIDまたはハンドIDがありません。"],
    ["加载失败:", "Load failed: ", "読み込み失敗:"],
    ["回放链接已复制", "Replay link copied", "リプレイリンクをコピーしました"],
    ["手牌回放", "Hand replay", "ハンドリプレイ"],
    ["当前无需跑马确认", "No Run-it-twice confirmation needed", "ランニング確認は不要です"],
    ["未知指令", "Unknown command", "不明なコマンド"],
    ["服务错误:", "Server error: ", "サーバーエラー:"],
    ["仅房主可", "Only the host can ", "ホストのみ可能: "],
    ["请先离开当前牌桌", "Please leave the current table first", "先にテーブルを退出してください"],
    ["牌桌不存在或已结束", "Table not found or already ended", "テーブルが存在しないか終了しています"],
    ["牌桌已满(12 人)", "Table is full (12 players)", "テーブルは満員です(12人)"],
    ["可行动玩家不足 2 人", "Not enough active players (need 2)", "アクティブプレイヤーが2人未満です"],
    ["对局进行中不可操作筹码", "Chips cannot be changed during a hand", "ハンド中はチップ操作できません"],
    ["对局进行中不可改设置", "Settings cannot be changed during a hand", "ハンド中は設定変更できません"],
    ["游戏已开始", "Game already started", "ゲームは開始済みです"],
    ["游戏未在进行", "Game is not running", "ゲームは進行中ではありません"],
    ["游戏未暂停", "Game is not paused", "ゲームは一時停止中ではありません"],
    ["请等待本手结束再结束游戏", "Wait for the current hand to finish", "現在のハンド終了後に終了してください"],
    ["本手尚未结束", "The hand is not over yet", "ハンドはまだ終了していません"],
    ["Show 已结束", "Show window has ended", "Showの時間が終了しました"],
    ["本手未参与", "You did not play this hand", "このハンドには参加していません"],
    ["无效的牌", "Invalid card", "無効なカード"],
    ["连接中,请稍候", "Connecting, please wait", "接続中です。お待ちください"],
    ["连接已断开,重连中…", "Disconnected, reconnecting…", "切断されました。再接続中…"],
    ["连接失败,请刷新页面", "Connection failed, please refresh", "接続に失敗しました。再読み込みしてください"],
    ["网络已断开,正在重连…","Connection lost, reconnecting…","接続が切れました。再接続中…"],
    ["网络异常,点击刷新页面","Network error. Tap to refresh.","ネットワークエラー。タップで再読み込み。"],
    ["离线","Offline","オフライン"],
    ["待补码","Rebuy needed","リバイ待ち"],
    ["下一手加入","In next hand","次ハンド参加"],
    ["设置已保存,下一手生效", "Settings saved for the next hand", "設定を保存しました(次ハンドから)"],
    ["已按昨日盈亏重新排座", "Reseated by yesterday's profit", "前日損益で着席し直しました"],
    ["请选择图片文件", "Please choose an image file", "画像ファイルを選択してください"],
    ["读取图片失败", "Failed to read the image", "画像の読み込みに失敗しました"],
    ["图片加载失败", "Failed to load the image", "画像の読み込みに失敗しました"],
    ["图片较大,本机保存失败,请换小一点的图片", "Image too large to save locally; try a smaller one", "画像が大きすぎて保存できません。小さい画像を使用してください"],
    ["已登录", "Signed in", "ログイン中"],
    ["买入上限", "Buy-in cap", "バイイン上限"],
    ["人可行动", "active", "人アクティブ"],
    ["人在座", "seated", "人在席"],
    ["点击加入", "Tap to join", "タップして参加"],
    ["的牌桌", "'s table", "のテーブル"],
    ["金额", "Amount", "金額"],
    ["买入", "Buy in", "バイイン"],
    ["Show / 两手牌间隔(秒)", "Show / hand interval (sec)", "Show / ハンド間隔(秒)"],
    ["等待玩家回座…","Waiting for players to return…","プレイヤーの戻り待ち…"],
    ["等待玩家回座或补码…","Waiting for players to return or rebuy…","プレイヤーの戻りまたはリバイ待ち…"],
    ["等待玩家补码,人数足够后自动继续", "Waiting for rebuys; will continue with enough players", "リバイ待ち。人数が揃えば自動再開します"],
    ["等待玩家补码…", "Waiting for rebuys…", "リバイ待ち…"],
    ["筹码已清空,请补码后继续", "Out of chips — rebuy to continue", "チップがなくなりました。リバイしてください"],
    ["已选择,等待其他玩家确认…", "Choice made — waiting for other players…", "選択済み。他のプレイヤーの確認待ち…"],
    ["未选择", "Not chosen", "未選択"],
    ["拒绝", "Decline", "拒否"],
    ["同意", "Agree", "同意"],
    ["当前筹码", "Stack", "現在のチップ"],
    ["累计买入", "Total buy-in", "累計バイイン"],
    ["累计卖出", "Total cash-out", "累計キャッシュアウト"],
    ["本手结束 · 可在 ", "Hand over · You can Show for ", "ハンド終了 · Showできます: "],
    ["s 内 Show 底牌", "s", "秒"],
    ["关闭", "Close", "閉じる"],
    ["取消", "Cancel", "キャンセル"],
    ["目标", "Target", "対象"],
    ["语言", "Language", "言語"],
    ["简体中文", "简体中文", "簡体字中国語"],
    ["提示:", "Note: ", "ヒント:"],
    ["翻牌前", "Preflop", "プリフロップ"],
    ["翻牌", "Flop", "フロップ"],
    ["转牌", "Turn", "ターン"],
    ["河牌", "River", "リバー"],
    ["翻牌前 PREFLOP", "PREFLOP", "プリフロップ PREFLOP"],
    ["翻牌 FLOP", "FLOP", "フロップ FLOP"],
    ["转牌 TURN", "TURN", "ターン TURN"],
    ["河牌 RIVER", "RIVER", "リバー RIVER"],
    ["【翻牌前 PREFLOP】", "【PREFLOP】", "【プリフロップ PREFLOP】"],
    ["【翻牌 FLOP】", "【FLOP】", "【フロップ FLOP】"],
    ["【转牌 TURN】", "【TURN】", "【ターン TURN】"],
    ["【河牌 RIVER】", "【RIVER】", "【リバー RIVER】"],
    ["【摊牌】", "【SHOWDOWN】", "【ショーダウン】"],
    ["【跑马第二轮】", "【RUN 2】", "【2回目】"],
    ["盲注:", "Blinds:", "ブラインド:"],
    ["本街投入(进行中):", "Street bets (in progress):", "ストリート投入(進行中):"],
    ["本街投入:", "Street bets:", "ストリート投入:"],
    ["赢得底池", "wins the pot", "がポットを獲得"],
    ["其他人弃牌", "others folded", "他のプレイヤーはフォールド"],
    ["第2轮", "Run 2", "2回目"],
    ["跟注", "Call", "コール"],
    ["加注 +", "Raise +", "レイズ +"],
    ["(本街至 ", " (street to ", " (ストリート "],
    ["过牌", "Check", "チェック"],
    ["弃牌", "Fold", "フォールド"],
    ["全下", "All-in", "オールイン"],
    ["赢", "wins", "獲得"],
    ["三条", "Three of a kind", "スリーカード"],
    ["两对", "Two pair", "ツーペア"],
    ["一对", "One pair", "ワンペア"],
    ["顺子", "Straight", "ストレート"],
    ["同花顺", "Straight flush", "ストレートフラッシュ"],
    ["同花", "Flush", "フラッシュ"],
    ["葫芦", "Full house", "フルハウス"],
    ["四条", "Four of a kind", "フォーカード"],
    ["高牌", "High card", "ハイカード"],
    ["皇家同花顺", "Royal flush", "ロイヤルフラッシュ"],
    ["底池", "Pot", "ポット"],
    ["玩家", "Player", "プレイヤー"],
    ["房主", "Host", "ホスト"],
    ["机器人", "Bot", "ボット"],
    ["离线", "Offline", "オフライン"],
    ["等待", "Waiting", "待機"],
    ["行动", "act", "アクション"],
    ["开始下一手", "Start next hand", "次のハンドを開始"],
    ["已暂离,点击「回座」返回牌桌", "Away. Tap Return to sit back in.", "離席中。「戻る」で着席に戻ります。"],
    ["已暂离", "Away", "離席中"],
    ["预输入不可用,请选择行动", "Pre-action unavailable; choose an action.", "プリアクション不可。アクションを選択してください。"],
    ["预输入", "Pre-action", "プリアクション"],
    ["已提交预输入…", "Pre-action submitted…", "プリアクションを送信しました…"],
    ["回座", "Return", "戻る"],
    ["暂离", "Away", "離席"],
    ["玩家信息", "Player info", "プレイヤー情報"],
    ["数据雷达", "Data radar", "データレーダー"],
    ["PNPP雷达", "PNPP radar", "PNPPレーダー"],
    ["加载中…", "Loading…", "読み込み中…"],
    ["暂无数据", "No data", "データなし"],
    ["暂无签名", "No signature", "署名なし"],
    ["暂无 PNPP 数据", "No PNPP data", "PNPPデータなし"],
    ["盈利", "Profit", "収益"],
    ["攻击", "Aggression", "攻撃"],
    ["摊牌", "Showdown", "ショーダウン"],
    ["选牌", "Selection", "カード選択"],
    ["稳定", "Consistency", "安定"],
    ["经验", "Experience", "経験"],
    ["买入/卖出金额", "Buy-in / cash-out amount", "バイイン/キャッシュアウト額"],
    ["单次买入 ≥ ", "Min buy-in ≥ ", "1回のバイイン ≥ "],
    ["补齐/卖出均受房主设置约束;", "Top-ups and cash-outs follow the host limits;", "追加バイイン/キャッシュアウトはホスト設定に従います;"],
    ["对局进行中不可操作筹码。", "Chips cannot be changed during a hand.", "ハンド中はチップ操作できません。"],
    ["上限", "Cap", "上限"],
    ["盈利 = 卖出 + 码量 - 买入", "Profit = cash-out + stack - buy-in", "損益 = キャッシュアウト + チップ - バイイン"],
    ["本桌账本", "Table ledger", "このテーブルの台帳"],
    ["总盈利", "Profit", "損益"],
    ["码量", "Stack", "チップ"],
    ["卖出", "Cash-out", "キャッシュアウト"],
    ["账本", "Ledger", "台帳"],
    ["点击加入 →", "Tap to join →", "タップして参加 →"],
    ["牌桌已结束,已回到主页", "Table ended. Back to home.", "テーブル終了。ホームに戻りました。"],
    ["点击加入", "Tap to join", "タップして参加"],
    ["等待开始", "Waiting", "開始待ち"],
    ["进行中", "In progress", "進行中"],
    ["已暂停", "Paused", "一時停止"],
    ["刷新", "Refresh", "更新"],
    ["去登录", "Log in", "ログイン"],
    ["行动倒计时(秒)", "Turn timer (sec)", "アクションタイマー(秒)"],
    ["盲注 BB", "Blinds BB", "ブラインド BB"],
    ["跑马", "Run it twice", "ランニング"],
    ["默认", "Default", "デフォルト"],
    ["网络错误,请重试", "Network error, please retry", "ネットワークエラー。再試行してください"],
    ["登录状态异常,请重试", "Login state error, please retry", "ログイン状態エラー。再試行してください"],
    ["加载失败,请重试。", "Load failed, please retry.", "読み込み失敗。再試行してください。"],
    ["暂无文字日志。", "No text log.", "テキストログはありません。"],
    ["请先在主页选择或创建牌桌", "Please choose or create a table first", "先にテーブルを選択または作成してください"],
    ["开始游戏", "Start game", "ゲーム開始"],
    ["结束游戏", "End game", "ゲーム終了"],
    ["关闭", "Close", "閉じる"],
    ["请输入用户名和密码", "Please enter your username and password", "ユーザー名とパスワードを入力してください"],
    ["登录中…", "Signing in…", "ログイン中…"],
    ["登录失败", "Sign-in failed", "ログイン失敗"],
    ["用户名或密码错误", "Incorrect username or password", "ユーザー名またはパスワードが違います"],
    ["图片处理失败", "Failed to process the image", "画像の処理に失敗しました"],
    ["轮到你行动", "Your turn", "あなたの番です"],
    ["行动已提交…", "Action submitted…", "アクションを送信しました…"],
    ["最小", "Min", "最小"],
    ["加注金额", "Raise amount", "レイズ額"],
    ["加注至", "Raise to", "レイズ:"],
    ["取消加注", "Cancel raise", "レイズをキャンセル"],
    ["½ 底池", "½ Pot", "½ ポット"],
    ["¾ 底池", "¾ Pot", "¾ ポット"],
    ["1 底池", "Pot", "1 ポット"],
    ["已按最小加注", "Using minimum raise", "最小レイズに合わせました"],
    ["最大", "Max", "最大"],
    ["已按最大加注", "Using maximum raise", "最大レイズに合わせました"],
    ["快捷买入金额", "Quick buy-in amounts", "クイックバイイン金額"],
    ["最低买入", "Minimum buy-in", "最小バイイン"],
    ["最低", "Min", "最小"],
    ["补至上限", "Up to cap", "上限まで"],
    ["还可买入", "Remaining buy-in", "追加バイイン可能"],
    ["已达累计买入上限,请联系房主调整或结束本场", "Cumulative buy-in cap reached. Ask the host to adjust it or end the session.", "累計バイイン上限です。ホストに相談するか、セッションを終了してください。"],
    ["本桌日志", "Table log", "テーブルログ"],
    ["点击放大/收起日志", "Tap to expand/collapse the log", "タップでログを展開/折りたたみ"],
    ["点击放大 ⌃", "Expand ⌃", "展開 ⌃"],
    ["点击收起 ⌄", "Collapse ⌄", "折りたたみ ⌄"],
    ["牌桌链接已复制", "Table link copied", "テーブルリンクをコピーしました"],
    ["点击复制牌桌链接", "Tap to copy the table link", "タップでテーブルリンクをコピー"],
    ["离开牌桌?", "Leave table?", "テーブルを退出しますか?"],
    ["离开后会自动卖出剩余筹码并释放座位;若本手仍在进行,将先弃牌并在结算后离开。", "Your remaining chips will be cashed out and your seat released. If a hand is active, you will fold and leave after settlement.", "残りチップは精算され、座席が解放されます。ハンド中の場合はフォールドし、精算後に退出します。"],
    ["确认离开", "Confirm leave", "退出を確認"],
    ["播放速度", "Playback speed", "再生速度"],
    ["速度", "Speed", "速度"],
    ["登录已失效,请刷新页面重新登录。", "Your session expired. Refresh and sign in again.", "ログイン期限が切れました。再読み込みしてログインしてください。"],
    ["本桌暂无已结束的手牌。", "No completed hands at this table yet.", "このテーブルには終了したハンドがありません。"],
    ["跑马两次", "Run it twice", "2回配牌"],
    ["人 · 查看 ›", "players · View ›", "人 · 表示 ›"],
    ["翻牌前结束", "Ended preflop", "プリフロップで終了"],
    ["手牌开始", "Hand starts", "ハンド開始"],
    ["手牌结束", "Hand ends", "ハンド終了"],
    ["盲注 ", "Blinds ", "ブラインド "],
    ["跑马第二轮", "Run 2", "2回目"],
    ["本手结束:", "Hand over:", "ハンド終了:"],
    ["开始 / 结束游戏在右上角。暂停后当前手结束即停;继续后自动开下一手。", "Start / End are at the top right. Pause stops after the current hand; Resume starts the next hand.", "開始/終了は右上。一時停止は現ハンド終了後に停止し、再開で次のハンドを開始します。"],
    ["盲注与跑马在下一手生效;排座仅在未开始时可用。", "Blinds and Run-it-twice apply from the next hand. Seating is available before the game starts.", "ブラインドとランニングは次ハンドから有効。着席変更は開始前のみ。"],
    ["请输入金额","Please enter an amount","金額を入力してください"],
    ["买入金额需 > 0", "Buy-in must be greater than 0", "バイインは0より大きい必要があります"],
    ["单次买入不得低于", "Minimum single buy-in is", "1回の最小バイイン:"],
    ["超出买入上限:累计已买", "Buy-in cap exceeded: already bought", "バイイン上限超過。累計バイイン:"],
    ["卖出金额需 > 0", "Cash-out must be greater than 0", "キャッシュアウトは0より大きい必要があります"],
    ["卖出金额超过当前筹码", "Cash-out exceeds your stack", "キャッシュアウトが現在のチップを超えています"],
    ["未轮到你行动", "It is not your turn", "あなたの番ではありません"],
    ["当前不可行动", "No action is available now", "現在アクションできません"],
    ["不能过牌", "Check is not available", "チェックできません"],
    ["无需跟注", "No call is needed", "コールは不要です"],
    ["不能加注", "Raise is not available", "レイズできません"],
    ["加注额需高于当前注", "Raise must exceed the current bet", "レイズは現在のベットより高い必要があります"],
    ["超出筹码", "Not enough chips", "チップ不足です"],
    ["加注不足最小加注", "Raise is below the minimum", "最小レイズ未満です"],
    ["未知动作", "Unknown action", "不明なアクション"],
    ["无资格确认", "You cannot confirm this", "確認権限がありません"],
    ["本手未结束", "The hand is not over", "ハンドは終了していません"],
    ["手牌尚未结束", "The hand is not over", "ハンドは終了していません"],
    ["至少需要 2 名玩家", "At least 2 players are required", "2人以上のプレイヤーが必要です"],
    ["至少需要 2 名已买入玩家", "At least 2 players must buy in", "2人以上のバイインが必要です"],
    ["尚未加入牌桌", "You have not joined a table", "テーブルに参加していません"],
    ["游戏已开始,座次已锁定", "The game has started and seats are locked", "ゲーム開始済み。座席は固定されています"],
    ["仅房主可添加机器人", "Only the host can add bots", "ホストのみボットを追加できます"],
    ["仅房主可排座", "Only the host can change seating", "ホストのみ座席を変更できます"],
    ["仅房主可改设置", "Only the host can change settings", "ホストのみ設定を変更できます"],
    ["仅房主可开始游戏", "Only the host can start the game", "ホストのみゲームを開始できます"],
    ["仅房主可暂停游戏", "Only the host can pause the game", "ホストのみゲームを一時停止できます"],
    ["仅房主可继续游戏", "Only the host can resume the game", "ホストのみゲームを再開できます"],
    ["仅房主可结束游戏", "Only the host can end the game", "ホストのみゲームを終了できます"],
    ["Show 还可进行", "Show available for", "Show可能時間:あと"],
    [" 秒", "s", "秒"],
    ["牌堆不足", "Not enough cards in the deck", "デッキのカードが不足しています"],
    ["跑马设置非法", "Invalid Run-it-twice setting", "ランニング設定が無効です"],
    ["跑马模式非法", "Invalid Run-it-twice mode", "ランニングモードが無効です"],
    ["玩家不存在", "Player not found", "プレイヤーが見つかりません"],
  ];

  // 长短语优先,避免部分覆盖
  P.sort((a, b) => b[0].length - a[0].length);

  function trIndex() { return lang === "en" ? 1 : (lang === "ja" ? 2 : 0); }

  function translateText(text) {
    if (!text || lang === "zh") return text;
    const idx = trIndex();
    let out = String(text);
    for (const row of P) {
      if (row[0] && out.includes(row[0])) {
        out = out.split(row[0]).join(row[idx]);
      }
    }
    return out;
  }

  const SKIP = new Set(["nm", "st", "seat-no", "tid", "tc-id", "timer", "bet-chip", "pot", "lg-name", "no-i18n"]);

  function localizeNode(node) {
    if (node.nodeType === 3) {
      const parent = node.parentElement;
      if (parent && [...parent.classList].some((c) => SKIP.has(c))) return;
      if (parent && parent.closest("script,style,textarea")) return;
      const next = translateText(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === "SCRIPT" || node.tagName === "STYLE") return;
    if (!node.classList.contains("nm") && !node.classList.contains("no-i18n")) {
      for (const attr of ["title", "aria-label"]) {
        if (node.hasAttribute && node.hasAttribute(attr)) {
          const value = node.getAttribute(attr);
          const next = translateText(value);
          if (next !== value) node.setAttribute(attr, next);
        }
      }
    }
    if (node.tagName === "INPUT" || node.tagName === "TEXTAREA") {
      if (node.placeholder) node.placeholder = translateText(node.placeholder);
      return;
    }
    if (node.tagName === "OPTION" || node.tagName === "SELECT") {
      // 继续遍历 option 文本
    }
    for (const child of Array.from(node.childNodes)) localizeNode(child);
  }

  function localizeDom(root) {
    localizeNode(root || document.body);
  }

  function apply() {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : lang;
    if (document.body) localizeDom(document.body);
    const replay = document.getElementById("rpApp") ||
      location.pathname.includes("hand-replayer");
    const titles = replay ? {
      zh: "YGEPN 手牌回放",
      en: "YGEPN Hand Replay",
      ja: "YGEPN ハンドリプレイ",
    } : {
      zh: "YGEPN 牌桌",
      en: "YGEPN Poker",
      ja: "YGEPN ポーカー",
    };
    document.title = titles[lang];
  }

  function setLang(next) {
    lang = LANGS.includes(next) ? next : "zh";
    localStorage.setItem("ygepn_lang", lang);
    location.reload();
  }

  window.I18N = {
    get lang() { return lang; },
    t: translateText,
    translateText,
    localizeDom,
    apply,
    set: setLang,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply);
  } else {
    apply();
  }
})();