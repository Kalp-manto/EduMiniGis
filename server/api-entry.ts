// ABOUTME: IGA Pages 无服务器函数入口（由 tsup 打包为 api/[[default]].js）
// IGA Pages 会把该 app 挂载在 /api 前缀下并剥掉前缀（框架内看到 /health 等），
// 而本仓库现有路由以 /api/... 全路径定义（server/routes/index.ts），
// 因此这里在匹配前把 /api 前缀补回去，从而完整复用现有路由、不改任何现有代码。
// 注意：不能调用 app.listen()（serverless 由平台接管监听）。
import express from 'express';
import router from './routes/index';

const app = express();

// 请求体解析（与 server.ts 保持一致：/api/chat、/api/diagnosis 依赖 req.body）
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 补回被 IGA 剥掉的 /api 前缀
app.use((req, _res, next) => {
  if (!req.url.startsWith('/api')) {
    req.url = `/api${req.url}`;
  }
  next();
});

app.use(router);

// 未匹配路由统一返回 404 JSON
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

export default app;
