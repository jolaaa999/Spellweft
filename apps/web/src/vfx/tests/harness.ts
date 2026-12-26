/**
 * 极简测试脚手架（不引入 vitest 等新依赖，避免和其它并行分支抢 package.json / lockfile）。
 *
 * 每个测试模块导出 `run()`，返回用例结果数组；
 * 由 tests/run.mjs 用 Vite 的 ssrLoadModule 加载后统一汇总。
 */

export interface TestCaseResult {
  name: string;
  ok: boolean;
  message: string;
}

export class TestRunner {
  private readonly cases: { name: string; fn: () => void | Promise<void> }[] = [];

  test(name: string, fn: () => void | Promise<void>): void {
    this.cases.push({ name, fn });
  }

  async run(): Promise<TestCaseResult[]> {
    const results: TestCaseResult[] = [];
    for (const testCase of this.cases) {
      try {
        await testCase.fn();
        results.push({ name: testCase.name, ok: true, message: "" });
      } catch (error) {
        const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
        results.push({ name: testCase.name, ok: false, message });
      }
    }
    return results;
  }
}

export function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error("断言失败: " + message);
}

export function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) throw new Error(`断言失败: ${message}（期望 ${String(expected)}，实际 ${String(actual)}）`);
}

export function assertClose(actual: number, expected: number, tolerance: number, message: string): void {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(`断言失败: ${message}（期望 ${expected}±${tolerance}，实际 ${actual}）`);
  }
}

export function assertInRange(actual: number, min: number, max: number, message: string): void {
  if (!(actual >= min && actual <= max)) {
    throw new Error(`断言失败: ${message}（应在 ${min}..${max}，实际 ${actual}）`);
  }
}
