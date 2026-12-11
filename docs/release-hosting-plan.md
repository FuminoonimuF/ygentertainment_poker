# 更新包外部托管与迁移方案(v1,2026-12-11)

目标:保持「清单走小服务器、二进制走外部高带宽平台」;换平台仅靠清单数据驱动,
客户端不硬编码任何托管商;任何阶段可一步回滚。

## 一、链路实测结论(本地假 CDN,未触碰生产)

| # | 测试 | 结果 |
| --- | --- | --- |
| 1 | 新客户端(PC ≥1.1.0)解析清单绝对 URL → 流式下载 → sha256 | ✅ 111,186,972B 全量、Content-Length 可用(进度条有总数)、sha/size 双匹配 |
| 2 | 旧客户端(≤1.0.9)`SERVER + url` 拼接绝对地址 | ❌ 拼出非法 URL(`…8787http://…`),**升级失败**——证明切换必须先满足客户端版本下限 |
| 3 | 模拟 GitHub Releases 资产 302 跳转→对象存储 | ✅ fetch 自动跟随,sha 一致,Content-Length 保留 |
| 4 | 清单透传 | 服务端 `/api/*/manifest` 为 `jsonify(json.load())` 透传,URL 字段与托管商无关 |

结论:**技术链路全部打通**;唯一约束是客户端能力版本(见四)。

## 二、目标链路(发版流水线,带闸门)

```
build.sh                    发布平台(可选)               自建服务器            客户端
[1] 编译+zip ──► [2] sha256/size ──► [3] 上传资产(先) ──►  [4] 校验资产 HEAD 200 + sha
                                                        [5] 生成 version.json
                                                            (urls=[主,镜像,相对兜底])
                                                        [6] 原子替换(tmp→校验→mv)
   ────────────────────────────────────────────────────► [7] /api/*/manifest(几 KB)
                                                          [8] 客户端按 urls 逐个尝试
                                                          ──► 下载(外部 CDN)──► sha256 ──► 安装
```

闸门规则:
- **先资产、后清单**:资产 HEAD 200 且 sha 匹配才允许替换 version.json(脚本内自动执行);
- **原子发布**:写 `version.json.tmp` → 校验 JSON → `mv` 覆盖,避免半发布态;
- **永远保留兜底**:自建 `/api/pc/download`、`/api/app/download` 不下线,文件驻留 `dist/`。

## 三、清单 Schema v2(迁移友好的关键设计)

```json
{
  "version_code": 13,
  "version_name": "1.2.0",
  "file": "YGEPN-PC-win32-x64-v1.2.0.zip",
  "sha256": "…",
  "size": 111186972,
  "url":  "/api/pc/download",
  "urls": [
    "https://<主托管>/v1.2.0/YGEPN-PC-win32-x64-v1.2.0.zip",
    "https://<镜像托管>/YGEPN-PC-win32-x64-v1.2.0.zip",
    "/api/pc/download"
  ],
  "notes": "…"
}
```

- `url`:老客户端专用(切换前保持相对路径);
- `urls`:新客户端按序尝试(绝对/相对混排,相对按自建服务器解析);
- **托管商信息只存在于清单**,客户端代码零改动即可换平台;
- 同名文件 + sha256 双保险:同版本可同时投放在任意多个平台,内容以 sha 为准;
- 文件名带版本号 → 平台侧永不覆盖,多平台并存无冲突,迁移期可长期双活。

## 四、客户端能力与迁移节奏(必须遵守)

| 客户端 | 能力 | 状态 |
| --- | --- | --- |
| PC ≤1.0.9 | 仅相对 URL | 现网存量(待淘汰) |
| PC 1.1.0 | 相对 + 单个绝对 URL | **已发布** |
| PC 下一版(1.2.0) | `urls` 多源+回退 | 待开发 |
| 移动端 ≤1.7.1 | 仅相对 URL | 现网存量 |
| 移动端下一版 | 相对 + 单个绝对 URL / `urls` | 源码已支持单个绝对 URL,待构建 |

迁移三步走:
1. **前置期**(现在):`url` 保持相对;先发 PC 1.2.0 + 移动端新版,把 `urls` 能力铺到设备;
2. **灰度期**:`url` 仍相对,`urls` 填 [外部主源, 自建兜底],观察 1~2 周(下载成功率、失败提示);
3. **切换期**:老客户端占比≈0 后,`url` 也改绝对地址,完成带宽卸载。

## 五、托管平台选型与迁移操作

### 实测速度(2026-12-11,测试机=腾讯云国内节点,12~20s 窗口)

| 源 | 实测吞吐 | PC 107MB 耗时 | APK 69MB 耗时 | 判定 |
| --- | --- | --- | --- | --- |
| npmmirror CDN(国内 CDN 上限参考) | **16.0 MB/s** | ~7s | ~4s | 仅参考(不托管任意文件) |
| Cloudflare 边缘(与 R2 同网络) | **0.75 MB/s** | ~2.4min | ~1.5min | 可用,体验一般 |
| GitHub Releases 直连 | **0.07 MB/s**(且 github.com 首连常超时) | ~25min | ~16min | **不可用作主源** |
| gh-proxy 公共加速 | 0.011 MB/s | 不可用 | 不可用 | 放弃 |
| 自建服务器(基线) | 0.37 MB/s | ~4.8min | ~3.1min | 现状瓶颈 |

> 说明:单机单窗口测量,存在时段波动;自家服务器为公网回环,数值可能略偏保守。用户端(家用宽带/4G)需按文末命令复测。

### 修正后的选型结论

| 平台 | 免费额度 | 单文件 | 实测/预期速度 | 用途 |
| --- | --- | --- | --- | --- |
| **Cloudflare R2** | 存储10GB+出口0元/GB | 大 | 0.75 MB/s(实测边缘代理) | **PC 包主源** |
| **Gitee Releases** | 免费 | ≤100MB | **2.1 MB/s(2026-12-11 实测:75MB 全量 35.5s,sha 一致)** | **PC+APK 主源(已启用)** |
| 七牛/又拍 | 10GB/月流量 | 大 | 国内 CDN 快 | 可选升级(需备案域名) |
| GitHub Releases | 带宽不限 | ≤2GB | 0.07 MB/s 直连 | 仅境外备份,不作主源 |
| 自建服务器 | — | — | 0.37 MB/s | **永久兜底源**(urls 末位) |

**最终建议(已落地)**:PC 与 APK 均走 **Gitee Releases**(实测 2.1MB/s,约为自建服务器 5.7 倍、
Cloudflare 的 2.8 倍);自建服务器永久兜底。2026-12-11 已完成:
- PC v1.2.0 资产上线 Gitee(tag `pc-v1.2.0`),清单已切换为 Gitee 绝对地址(同版本号,客户端无感);
- APK v1.7.1 资产已预传 Gitee(tag `apk-v1.7.1`),清单暂未切换(等移动端支持绝对地址的版本)。

**迁移操作(以 A→B 平台为例)**:
1. 在 B 上传同版本资产 → `curl -I` 验证 200 + sha 对照;
2. 重发清单:`BIN_BASE=<B> BIN_MIRRORS=<A>` 生成 `urls=[B,A,/api/…], url=<当前策略>`;
3. 验证双源下载、sha 一致;一周后从 `urls` 移除 A;B 稳定后 A 停用;
4. 全程客户端零改动、零发版。

## 六、故障矩阵与处理

| 故障 | 客户端行为(设计) | 运维动作 |
| --- | --- | --- |
| 主源 404/超时(8s) | 自动尝试下一源(含自建兜底) | 修复资产或移出 `urls` |
| sha256 不匹配 | 丢弃该源文件,尝试下一源;全失败提示手动下载 | 平台被污染/上传损坏,重新上传 |
| Content-Length 缺失 | 进度退化为不确定态,不影响完成判定(以 sha 为准) | 检查平台压缩传输设置 |
| 全部源失效 | 弹窗失败 + 保留旧版本运行 | 用 `BIN_BASE` 不设重发即回滚 |
| 发布事故(清单错发) | version_code 不回退规则:重发正确清单 | 原子替换 + 保留上一版 version.json 备份 |

## 七、实施清单(批准后按序)

1. `pc/tools/build.sh`:manifest v2(`urls`、`BIN_MIRRORS`、原子写、资产 HEAD+sha 校验);可选 `GITHUB_TOKEN` 时 `gh release create` 自动上传;
2. `apk/build.sh`:同上(APK 单文件);
3. PC `app.js`:下载按 `urls` 顺序尝试 + 失败切换提示;移动端 `Updater.java` 同构(下次构建生效);
4. `service/app.py` 无改动(透传);自建下载端点保留为兜底;
5. 文档:README 发版 runbook(含 GitHub/R2 两条命令模板)。

## 八、回滚

- 清单级:删 `BIN_BASE` 重跑 build.sh → 恢复纯自建托管(1 分钟);
- 资产级:自建 `dist/` 永续保档,平台删除不影响兜底;
- 客户端级:无需回滚(多源设计天然向后兼容)。

---
现状备注:PC 1.1.0(已发布)具备单绝对 URL 能力但未启用;生产托管方式与发布内容未做任何变更。
## 九、全 Cloudflare(R2)托管操作手册

适用:APK 与 PC 包全部走 Cloudflare R2;manifest(清单)仍由自建服务器透传
(每个客户端每次检查只拉几百字节,不构成带宽压力;客户端清单地址是写死的,
搬到 Cloudflare 需要再改客户端,不推荐)。

### 1. 开通 R2(一次性,约 10 分钟)
1. [dash.cloudflare.com](https://dash.cloudflare.com) 注册免费账号 → 邮箱验证;
2. 左侧 **R2 Object Storage** → 按引导开通(注意:**R2 需要绑定一张支付方式**,
   免费额度内不扣费;无国际卡的账号可能无法开通,这是前置门槛);
3. **Create bucket**:名称如 `ygepn`;位置选 **Automatic**(或 APAC 均可,后期可迁);
4. 打开桶 → **Settings → Public access**:
   - 快速方案:`r2.dev subdomain` 打开 → 得到 `https://pub-xxxxxxxx.r2.dev`
     (官方标注"非生产用途",有速率限制,朋友局规模可用);
   - 推荐方案:**自定义域名**(如 `dl.yourdomain.com`,域名需托管在同一 Cloudflare
     账号的免费套餐)→ 无速率限制、可全量 CDN 缓存、迁移最稳。

### 2. 上传文件(两选一)
**A. 控制台手工上传**:**R2 → 桶 → Upload**,拖入
`pc/dist/YGEPN-PC-win32-x64-vX.Y.Z.zip` 与 `apk/dist/YGEPN.apk`,放**桶根目录**
(文件名原样保留;APK 固定名 `YGEPN.apk` 会被新版本覆盖,PC 包带版本号天然不覆盖)。
上传时建议设置 Metadata:`Cache-Control: public, max-age=31536000, immutable`。

**B. 命令行上传(推荐,可脚本化)**:
1. R2 → **Manage R2 API Tokens** → Create token(权限 Object Read & Write,指定桶)→
   记下 Access Key ID / Secret Access Key / Endpoint(`https://<账号ID>.r2.cloudflarestorage.com`);
2. 本机配置 rclone:
```
rclone config  # n=s3 provider=Cloudflare access_key_id=… secret_access_key=… endpoint=https://<账号ID>.r2.cloudflarestorage.com
```
3. 上传:
```bash
rclone copy pc/dist/YGEPN-PC-win32-x64-v1.2.0.zip r2:ygepn/
rclone copy apk/dist/YGEPN.apk                    r2:ygepn/
```

### 3. 发版(客户端已是现成能力,仅一条命令)
```bash
# PC(要求所有 PC 客户端 ≥1.1.0,已支持绝对 URL)
cd pc
BIN_BASE="https://pub-xxxxxxxx.r2.dev" \
  VER=1.2.0 CODE=12 NOTES="更新说明" ./tools/build.sh

# APK(注意版本门槛:现网移动端 ≤1.7.1 不识别绝对 URL,
# 先发一版带"绝对 URL 支持"的移动包,再把 APK 切到 R2)
BIN_BASE="https://pub-xxxxxxxx.r2.dev" \
  VER_NAME=1.7.2 VER_CODE=15 VER_NOTES="…" ./build.sh
```
顺序铁律:**先确认文件已上传且 `curl -sI` 返回 200 → 再跑 build.sh 发布清单**。
build.sh 会把清单 `url` 写成 `<BIN_BASE>/<文件名>`,客户端直接向 R2 拉包,
自建服务器 `/api/*/download` 仍保留为兜底端点(文件继续留在 dist/)。

### 4. 验证清单
```bash
curl -s  http://101.34.67.45:8787/api/pc/manifest          # url 字段为 R2 绝对地址
curl -sI "https://pub-xxxxxxxx.r2.dev/YGEPN-PC-win32-x64-v1.2.0.zip"  # 200 + content-length
sha256sum 对照清单 sha256                                  # 客户端也会二次校验
```
旧版本兼容:PC ≤1.0.9 / 移动 ≤1.7.1 不识别绝对地址 → 切换前先完成客户端版本铺设,
或过渡期保持 `BIN_BASE` 不设。

### 5. 后续迁移(仍在 Cloudflare 内)
- r2.dev → 自定义域名:建域名路由 → 上传不变 → 发版改 `BIN_BASE` 即可,
  客户端无感;manifest 数据驱动,一步回滚(删 BIN_BASE 重发)。
- R2 → 其他平台:同一套方法(上传新平台 → `BIN_BASE` 指新址 → 旧平台留作镜像或下线)。

## 十、PC 客户端体积优化(2026-12-11 已发布 v1.2.0)

| 项 | 优化前 | 优化后 |
| --- | --- | --- |
| 语言包(locales) | 55 套 / 39MB | 中·英·繁 3 套 |
| Chromium 许可 HTML | 9.1MB | 已剔除 |
| 压缩格式 | zip(107MB) | **tar.xz(74.6MB / 71.2MiB)** |

结论:**PC 包同样可放 Gitee Releases(≤100MB)**,国内免费高带宽路径全通:
- 自动更新:客户端下载后以 `update.bat` 内 Windows `tar` 解压,xz 由 magic 自动识别,
  无需改动客户端;**要求 Win10 1803+**(自带 bsdtar);
- 首次手工安装:`.tar.xz` 需 `tar -xf` 或 7-Zip 解压(资源管理器不支持直接打开)。

## 十一、Gitee Releases 自动化(已接入构建)

Gitee 没有官方 CLI,但开放 API v5 完整支持「建发行版 + 传附件」;已实现
`tools/gitee_release.sh`(PC 与 APK 各一份),并在两端 `build.sh` 内置可选分支:

```bash
# PC:一条命令完成 编译→上传→发清单
cd pc
GITEE_REPO=fumino/ygentertainment_pokernow \
GITEE_TOKEN=<私人令牌> \
VER=1.2.1 CODE=13 NOTES="更新说明" ./tools/build.sh

# APK(需移动端已支持绝对地址)
cd apk
GITEE_REPO=fumino/ygentertainment_pokernow \
GITEE_TOKEN=<私人令牌> \
VER_NAME=1.7.2 VER_CODE=15 VER_NOTES="…" ./build.sh
```

- **私人令牌**:gitee.com → 头像 → 设置 → 安全设置 → 私人令牌 → 新建(仅勾 `projects`);
- **行为**:按 `pc-v<VER>` / `apk-v<版本>` 查找同 tag 发行版(有则复用)→ 上传附件 →
  HEAD 校验直链 → 输出 `BIN_BASE` 并写入清单 `url`;
- **失败即中止发布**(避免清单指向不存在的资产),自建服务器兜底始终保留;
- **限制**:单附件 ≤100MB(脚本上传前预检);同一 tag 下同名附件重复上传会失败,
  换版本 tag 或删除旧附件即可;token 建议用环境变量传入并避免留在命令历史。

## 十二、移动端两段式升级(2026-12-11 执行)

目标:旧客户端先升到「小体积中间版」(含最新升级逻辑),再切外部源,避免一次性
把全体流量压到 Gitee、也避免旧版直接跳版带来的不可控因素。

```
1.7.1(现网)
  └─① 升级到 1.7.2:25MB,走自建服务器(清单 url 为相对地址 /api/app/download)
       └─② 升级到 1.7.3:25MB,走 Gitee Releases(清单 url 为绝对地址)
```

- ① 已完成:线上清单 `13 / 1.7.2`,服务器 `/api/app/download` 为 1.7.2 包;
- ② 切换命令(待 1.7.2 覆盖率足够后执行):
```bash
cd apk
NOTES="v1.7.3: 下载源切换至Gitee" \
  ./tools/switch_release.sh dist/YGEPN-v1.7.3.apk 1.7.3 14 apk-v1.7.3
```
  该脚本用历史包直接重发清单(无需重编译),自动复制为 dist/YGEPN.apk、计算
  sha256/size 并写入 Gitee 绝对地址;1.7.3 的 Gitee 资产已提前上传完毕。

**兼容兜底**:≤1.7.1 的更新器忽略清单 url、固定请求服务器端点,二次切换后漏升的用户
仍会从服务器拿到 1.7.3 包(sha 与清单一致),升级不会失败。
