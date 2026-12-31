import { expect, it } from 'vitest';
import { visibleRows } from './visibleRows';

const moves = Array.from({ length: 587 }, (_, i) => ({ step: i + 1 }));

it('短谱保留所有行，长谱滚到任意位置仍保留光标和焦点', () => {
  const short = moves.slice(0, 81);
  expect(visibleRows(short, 4, 7, 0, 160, 81 * 38)).toBe(short);
  const items = visibleRows(moves, 587, 421, 200 * 38, 270, 587 * 38);
  expect(items.map(row => row.step)).toEqual(expect.arrayContaining([201, 202, 207, 421, 587]));
  expect(items).toHaveLength(28);
  expect(items.find(row => row.step === 201)).toBe(moves[200]);
});

it('长谱在不同高度与首尾跳转时覆盖视口，回到开局时保留首行', () => {
  for (const pitch of [31, 35, 38]) for (const top of [0, 17, 81, 103, 566]) {
    const height = 270;
    const visible = visibleRows(moves, 0, 0, top * pitch, height, 587 * pitch);
    const expected = moves.filter(({ step }) => {
      const rowTop = (step - 1) * pitch;
      return rowTop < top * pitch + height && rowTop + pitch > top * pitch;
    });
    expect(visible).toEqual(expect.arrayContaining([...expected, moves[0]]));
  }
});
