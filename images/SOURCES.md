# 一二和布布图片素材

原角色作者：黄小B。以下记录素材分享页和处理方式，方便后续更换或核对来源；分享页没有标明开放许可。

## 用户提供的原图

| 页面文件 | 原图 | 处理 |
| --- | --- | --- |
| `duo-balloons.webp` | `mascot.jpg` | 裁掉手机界面和黑边，保留完整的 1080 × 1080 画面，压缩至 640 × 640 |
| `duo-reading.webp` | `yier-bubu.jpg` | 裁掉手机界面和黑边，保留完整的 1080 × 1080 画面，压缩至 640 × 640 |

原始 JPG 保留不变，页面使用单独的裁剪版本。

## 搜索补充的动图

素材查找日期：2026-11-03。通过必应搜索和堆糖站内搜索查找，与用户提供的角色图片逐一比对后选用。

| 文件 | 场景 | 分享页 | 原始图片 |
| --- | --- | --- | --- |
| `duo-welcome.webp` | 首页欢迎、菜单加载提示 | [堆糖：一二](https://www.duitang.com/blog/?id=1534087107) | [GIF 原图](https://a-ho-img.dtstatic.com/uploads/blog/202408/13/DWSobZmNhd6pdmL.gif) |
| `duo-eating.webp` | 空餐盘提示，两只小熊一起吃东西 | [堆糖：一二](https://www.duitang.com/blog/?id=1534087209) | [GIF 原图](https://a-ho-img.dtstatic.com/uploads/blog/202408/13/2YSx0OVQh6Yp6l0.gif) |
| `duo-kiss.webp` | 下单成功，两只小熊贴贴 | [堆糖：一二](https://www.duitang.com/blog/?id=1539717738) | [GIF 原图](https://a-ho-img.dtstatic.com/uploads/blog/202410/14/P5SxggMBhbz6mZq.gif) |

动图保留原始帧时长和透明背景，按所有帧的内容边界统一裁剪，转换为循环播放的 WebP，避免外站防盗链和多余留白。每张动图都提供 `-still.webp` 静帧；系统开启减少动态效果时，页面通过 `<picture>` 自动选择静帧。

`favicon.png` 由欢迎素材的静帧生成。后台使用静态图片。

企业微信单条图文消息使用欢迎图的公开 GIF 原始地址（上表 `duo-welcome.webp` 对应的原始图片），供客户端直接加载；站点本身仍使用本地压缩版本。可在后台更换为其他可公开读取的 HTTPS 图片地址。
