// 只在系统文案的展示边界使用，棋谱备注、聊天和名称保持原文。
export function headline(text: string): string {
  return text.trimEnd().replace(/。+$/, '');
}

export function sentence(text: string): string;
export function sentence(text?: string): string | undefined;
export function sentence(text?: string) {
  const value = text?.trimEnd();
  return value && !/[。！？…!?.]$/.test(value) ? value + '。' : value;
}

// 引擎和校验器提供中文原因。浏览器抛出的脚本地址、调用栈和异常类型不进入消息栏。
export function errorHint(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /[\u3400-\u9fff]/.test(message) && !/(?:\w+:\/\/|[a-z]:\\|\n\s*at |^\w*Error:)/i.test(message)
    ? sentence(message) : fallback;
}

export function searchError(error: unknown) {
  return errorHint(error, 'AI 搜索未完成，请重试。');
}
