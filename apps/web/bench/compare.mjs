export function difference(left, right) {
  if (!left?.length || left.length !== right?.length) throw Error('模型输出缺失或形状不同');
  let error = 0;
  for (let i = 0; i < right.length; i++) {
    // 浏览器结果经 JSON 传输后，NaN 和 Infinity 都会变为 null，不能当作 0。
    if (!Number.isFinite(left[i]) || !Number.isFinite(right[i])) throw Error('模型输出有非有限数');
    error = Math.max(error, Math.abs(left[i] - right[i]));
  }
  return error;
}

export function compare(room, browser, catalog, layouts) {
  return catalog.map(({ id, sha256 }) => {
    const a = room[id], b = browser[id];
    if (!layouts[id]?.kernel || a.kernel !== layouts[id].kernel || b.kernel !== a.kernel)
      throw Error('推理内核不一致 ' + id);
    if (!Number.isFinite(a.d4) || !Number.isFinite(b.d4)) throw Error('对称性误差无效 ' + id);
    return { id, sha256, kernel: a.kernel, room: difference(a.values, a.onnx), browser: difference(b.values, a.onnx),
      between: difference(a.values, b.values), symmetry: Math.max(a.d4, b.d4) };
  });
}
