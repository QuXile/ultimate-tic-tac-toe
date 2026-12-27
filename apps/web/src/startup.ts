import { initializeRules } from '@uttt/core';

// 在加载界面和读取存档前先确认规则可用。
export const target = document.getElementById('app')!;
try {
  initializeRules();
} catch (error) {
  target.setAttribute('role', 'alert');
  target.textContent = '棋盘需要 WebAssembly 才能运行。请检查浏览器是否支持并允许本站使用它，然后刷新页面。';
  throw error;
}
