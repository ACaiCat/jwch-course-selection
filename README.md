# 福大选课助手

基于 **React 19 + TypeScript + Vite + Tailwind CSS + Radix UI** 的福州大学教务处选课排课与周课表预览工具，课表配色、时间表与校区前缀处理参考了 `fzuhelper-app` 与 `fzuhelper-server`。

## 功能特性

- **教务处实时登录与选课拉取**：内置 Vite 开发代理（`vite.config.ts`）与零依赖生产 Node 服务（`server/prod-server.ts`），复用 `MD5(16)` + 自动验证码识别 + `SSOLogin` 流程；密码不落盘、不写入浏览器存储，仅在本地持久化会话 Cookie（7 天有效期，支持退出与 401 自动失效）。
- **实时校历与教室规范化**：直接拉取 `jwcjwxt2.fzu.edu.cn:82/xl.asp` 计算学期起止日期与总周数，并移植 `fzuhelper-server` 的教室校区前缀去除规则；未完成教师评议被拦截时给出明确提示。
- **选课与周课表联动**：
  - 搜索、课程类型筛选、`无冲突` / `未选` 开关；未选课程默认展开、已选课程默认收起。
  - 精确到周次与单双周奇偶的冲突检测；桌面端悬停预览、手机端点击预览，改选预览自动隐藏同组旧班次。
  - 单班次必修课（排除英语专题）自动锁定为「已固定」；清空操作支持 6 秒撤销。
  - 按 `学号 + 学期` 自动保存已选课程到浏览器 `localStorage`。
- **响应式课表体验**：
  - 内置 4 套课表配色与 OKLab 半透明色彩补偿，支持深色/浅色模式。
  - 桌面端一屏填满 11 节课、无整页滚动；手机端 7 天一屏显示、无横向滚动，支持三栏连贯左右滑动切换周。

## 本地开发

```bash
npm install
npm run dev
```

## 生产构建

```bash
npm run build:prod
PORT=15452 HOST=127.0.0.1 BASE_PATH=/fzu-course node dist-server/server.mjs
```
