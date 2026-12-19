# 自助注册账号邮箱网站

邮箱注册 / 登录 / 用户中心。密码加密存储（scrypt），用户数据存 `data.json`。

## 本地运行
```bash
npm install
npm start        # http://localhost:3000
```

## 开启邮箱验证码（可选）
需要一个能发信的邮箱（QQ/163 邮箱开启 SMTP 后用授权码，不是登录密码）。
设置环境变量后重启：
```
SMTP_HOST=smtp.qq.com
SMTP_PORT=465
SMTP_USER=你的邮箱@qq.com
SMTP_PASS=SMTP授权码
REQUIRE_CODE=1
```
不配则跳过验证码，用户填邮箱+密码直接注册。

## 管理员
查看全部注册用户：`GET /api/admin/users`，请求头 `x-admin-password: <ADMIN_PASSWORD>`
上线前务必设置环境变量 `ADMIN_PASSWORD`（默认 admin123）。

## 部署到 Render
1. 把本文件夹传到 GitHub 仓库
2. Render 新建 Web Service，Build Command: `npm install`，Start Command: `npm start`
3. 在 Environment 里填 `ADMIN_PASSWORD`（和上面的 SMTP 变量，如需验证码）
4. 注意：Render 免费版文件系统不持久，`data.json` 在重启/重新部署后会清空；
   正式长期用需挂 Persistent Disk（付费）或换数据库。
