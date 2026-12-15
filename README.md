# CleanNav

无广告的公交/地铁到站提醒 + 路线查询 App（自用）。Capacitor 8 + 原生 iOS 外壳，Windows 上开发，GitHub Actions 云 Mac 编译未签名 IPA，Windows 上用 Sideloadly 签名装机。

## 功能

- 高德地图路线规划：公交（含地铁/换乘）、驾车、步行
- 目的地搜索（输入提示 + 地理编码）
- 公交到站提醒：后台定位 + 距离判定，到站前约 500m 本地通知 + 震动 + 语音
- 地铁段：地下无 GPS 时按站间时间估算倒计时，可手动「下一段」
- 地图显示：高德 JS API，加载失败自动降级静态地图
- 所有界面自己写，无广告

## 本地开发（Windows）

```bash
npm install
npm run dev        # 浏览器打开 http://localhost:5173 调试界面
npm run build      # 产出 dist/
```

浏览器里没有后台定位/本地通知，能调 UI 和接口；真机行为要装机后验证。

## 一、申请高德 key（5 分钟）

1. 打开 https://lbs.amap.com ，注册并完成个人实名认证。
2. 控制台 → 应用管理 → 创建新应用（名字随意）。
3. 在应用下「添加 Key」两次：
   - 第一次：服务平台选 **Web服务** → 得到 **Web 服务 key**（必填，填 App 设置第一项）。
   - 第二次：服务平台选 **Web端(JS API)** → 得到 **JS API key** 和配对的 **安全密钥 jscode**（可选，填 App 设置第二、三项）。
4. 域名白名单不用配（自用）。

> 个人认证开发者配额：路径规划/公交规划/地理编码 5000 次/天；搜索类（输入提示、关键字）100 次/天。自用足够。

## 二、推到 GitHub

先在 GitHub 网页新建空仓库 `clean-nav`（不要勾选 README），然后在本目录执行：

```bash
git remote add origin https://github.com/cqxhj666/clean-nav.git
git push -u origin main
```

推送后 `.github/workflows/ios.yml` 会自动在 `macos-15` runner 上跑：
`npm ci` → `npm run build` → `npx cap sync ios` → `xcodebuild archive`（不签名）→ 打包 `App-unsigned.ipa` → 上传为 artifact。

也可以在仓库 Actions 页面点 **Run workflow** 手动触发。构建约 5–10 分钟。

## 三、下载并安装到 iPhone（Windows）

1. 打开 Actions → 最新一次运行 → 页面底部 **Artifacts** → 下载 `CleanNav-unsigned-ipa` → 解压得到 `App-unsigned.ipa`。
2. Windows 上安装 [iTunes](https://apps.microsoft.com/detail/9pb2mzy5s5p4)（微软商店版）和 [Sideloadly](https://sideloadly.io/)。
3. iPhone 用数据线连电脑，解锁并点「信任此电脑」。
4. 打开 Sideloadly：把 ipa 拖进去，Apple ID 填你的 Apple ID，点 Start，输入 Apple ID 密码（或专用密码）。
5. 首次安装后：iPhone 设置 → 通用 → VPN与设备管理 → 信任你的开发者证书。
6. iOS 16 及以上还要开：设置 → 隐私与安全性 → 开发者模式 → 打开并重启。

> 免费 Apple ID 签名 **7 天过期**，过期后 App 打不开，用 Sideloadly 重新装一次即可（覆盖安装，数据保留）。想免掉重签就买 $99/年 开发者账号，用同样方式或 TestFlight。

## 四、App 内使用

1. 打开 App → 设置里填入高德 key → 保存。
2. 授权定位（建议选「始终允许」）和通知权限。
3. 搜索目的地 → 选公交/驾车/步行 → 查询路线 → 点一个方案。
4. 点「开始行程」→ 后台定位开始，到站前会推送通知 + 震动。
5. 地铁段进隧道后 GPS 失效，App 自动切到时间估算；不放心可手动点「下一段」。

## 已知限制

- **高德不提供实时公交到站数据**：提醒依据是你自己的 GPS 位置与站点坐标的距离，不是“车还有几分钟到”。
- **地铁地下无 GPS**：按 `站数 × 站间时间` 估算，时间来自高德公交方案的整段耗时。
- **高德 JS API 在 WKWebView 里可能报域名错误**：脚本加载失败会自动降级为静态地图（用 Web 服务 key 出图）；地图空白时把 JS API key 和安全密钥填对即可。
- **语音播报**用系统 TTS，WKWebView 里可能不出声，通知和震动不受影响。
- 跨城公交的 `cityd` 目前用当前定位城市，跨城线路可能查不到。
- 未签名 IPA 每次改代码都要 push → 等 CI → 重新 Sideloadly 安装。

## 目录结构

```
src/
  main.js      界面状态与事件
  amap.js      高德 Web 服务 API 封装
  geo.js       WGS84→GCJ02、距离、格式化
  trip.js      行程引擎（分段、到站判定、提醒事件）
  native.js    Capacitor 原生能力封装（后台定位/通知/震动/语音）
  map.js       高德 JS API 加载
  style.css    样式
ios/           Capacitor iOS 工程（已写入定位/后台模式权限）
.github/workflows/ios.yml   云编译 workflow
```
