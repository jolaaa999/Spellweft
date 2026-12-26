import type { Handler } from './types.js';

interface Route {
  method: string;
  path: string;
  handler: Handler;
}

/**
 * 极简路由器：本服务路由数量固定且全是静态路径，
 * 用精确匹配就够了，不需要引入 path-to-regexp 之类的依赖。
 */
export class Router {
  private readonly routes: Route[] = [];

  add(method: string, path: string, handler: Handler): void {
    this.routes.push({ method: method.toUpperCase(), path, handler });
  }

  match(method: string, pathname: string): { handler: Handler | null; allowedMethods: string[] } {
    const allowedMethods: string[] = [];
    for (const route of this.routes) {
      if (route.path !== pathname) continue;
      if (route.method === method) return { handler: route.handler, allowedMethods };
      allowedMethods.push(route.method);
    }
    return { handler: null, allowedMethods };
  }

  /** 供 OPTIONS 预检与 405 响应使用。 */
  allowedMethodsFor(pathname: string): string[] {
    return this.routes.filter((route) => route.path === pathname).map((route) => route.method);
  }
}
