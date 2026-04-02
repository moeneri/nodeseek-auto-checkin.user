# NodeSeek 自动签到

仓库地址：
[https://github.com/moeneri/nodeseek-auto-checkin.user](https://github.com/moeneri/nodeseek-auto-checkin.user)

直接安装：
[https://raw.githubusercontent.com/moeneri/nodeseek-auto-checkin.user/main/nodeseek-auto-checkin.user.js](https://raw.githubusercontent.com/moeneri/nodeseek-auto-checkin.user/main/nodeseek-auto-checkin.user.js)

脚本文件：
[nodeseek-auto-checkin.user.js](./nodeseek-auto-checkin.user.js)

## 安装

1. 安装 Tampermonkey。
2. 打开上面的“直接安装”链接。
3. 在 Tampermonkey 弹出的安装页面中确认安装。

## 使用

1. 登录 NodeSeek。
2. 打开任意 `https://www.nodeseek.com/*` 页面。
3. 脚本会在页面加载后自动检测当天签到状态。
4. 如果页面已显示当天已签到，脚本不会重复提交。
5. 如果尚未签到，脚本会自动尝试完成签到。
