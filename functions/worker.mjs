import { handleApi } from './app.mjs';

export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
    // API 由 Worker 处理，其余请求交给同一部署中的静态资源。
    if (path === '/api' || path.startsWith('/api/')) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  }
};
