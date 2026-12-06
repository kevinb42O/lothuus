import test from 'node:test';
import assert from 'node:assert/strict';
import { collectionLayout, captionHeight } from './grid-layout';

test('portrait, landscape and square enlargements preserve the actual photo ratio', () => {
  const ids = Array.from({ length: 195 }, (_, i) => String(i));
  for (const ratio of [.3, .75, 1, 4 / 3, 2.5]) for (const columns of [2, 3, 4, 6, 8]) {
    for (let i = 0; i < ids.length; i++) {
      const { cells, height } = collectionLayout(ids, columns, { id: ids[i], column: i % columns, row: Math.floor(i / columns), aspectRatio: ratio }, 140, 10);
      assert.deepEqual(cells.map(c => c.id), ids);
      const expanded = cells[i];
      assert.ok(Math.abs(expanded.width / (expanded.height - captionHeight) - ratio) < .00001);
      for (const tile of cells) {
        assert.ok(tile.x >= 0 && tile.x + tile.width <= columns * 150 - 10 + .001);
        assert.ok(tile.y >= 0 && tile.y + tile.height <= height + .001);
        if (tile === expanded) continue;
        const overlaps = Math.min(tile.x + tile.width, expanded.x + expanded.width) - Math.max(tile.x, expanded.x) > .001
          && Math.min(tile.y + tile.height, expanded.y + expanded.height) - Math.max(tile.y, expanded.y) > .001;
        assert.equal(overlaps, false, `Photo overlaps ${tile.id}`);
      }
      for (let column = 0; column < columns; column++) {
        const tiles = cells.filter(c => !c.expanded && c.column === column).sort((a, b) => a.y - b.y);
        for (let j = 1; j < tiles.length; j++) assert.ok(tiles[j].y >= tiles[j - 1].y + tiles[j - 1].height + 10 - .001);
      }
    }
  }
});

test('neighbors resume immediately below the actual caption, without rounding to a square footprint', () => {
  const ids = Array.from({ length: 40 }, (_, i) => String(i));
  const { cells } = collectionLayout(ids, 8, { id: '0', column: 0, row: 0, aspectRatio: 4 / 3 }, 140, 10);
  const expanded = cells[0];
  const underneath = cells.find(c => !c.expanded && c.column === expanded.column && c.y > expanded.y)!;
  assert.ok(Math.abs(underneath.y - expanded.y - expanded.height - 10) < .001);
});

test('empty collections, removed selections, invalid ratios and extreme anchors remain valid', () => {
  assert.deepEqual(collectionLayout([], 8, null), { cells: [], height: 0, insertionOffsets: [] });
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(collectionLayout(ids, 4, { id: 'removed', column: 0, row: 0, aspectRatio: 1 }), collectionLayout(ids, 4, null));
  const { cells } = collectionLayout(ids, 4, { id: 'b', column: 99, row: 999, aspectRatio: NaN });
  assert.equal(cells[1].column, 1); assert.equal(cells[1].row, 0);
  assert.equal(cells[1].width, cells[1].height - captionHeight);
});

test('products fill the row beside the pickup card and avoid it when a portrait opens', () => {
  const ids = Array.from({ length: 60 }, (_, i) => String(i));
  const card = { row: 8, column: 0, span: 3, height: 184 };
  const rest = collectionLayout(ids, 6, null, 140, 10, [card]);
  assert.equal(rest.insertionOffsets[0], 8 * 150);
  assert.equal(rest.cells[48].y, rest.insertionOffsets[0]);
  assert.equal(rest.cells[48].column, card.span);

  for (const index of [42, 48, 54]) {
    const { cells, insertionOffsets: [insertionY], height } = collectionLayout(ids, 6,
      { id: ids[index], column: 0, row: Math.floor(index / 6), aspectRatio: .65 }, 140, 10, [card]);
    assert.ok(insertionY !== undefined);
    for (const tile of cells) {
      if (tile.column < card.span) {
        assert.ok(tile.y + tile.height <= insertionY - 10 + .001 || tile.y >= insertionY + card.height + 10 - .001);
      }
      assert.ok(tile.y + tile.height <= height);
    }
  }
});

test('three staggered pickup cards reserve space while nearby products expand', () => {
  const ids = Array.from({ length: 404 }, (_, i) => String(i));
  for (const columns of [2, 3, 4, 6, 8]) {
    const span = Math.min(3, columns);
    const right = columns - span;
    const cards = [
      { row: 8, column: 0, span, height: 140 },
      { row: 23, column: Math.floor(right / 2), span, height: 140 },
      { row: 39, column: right, span, height: 140 },
    ];
    for (const card of cards) for (const offset of [-1, 0, 1]) {
      const row = card.row + offset;
      const index = row * columns + card.column;
      const { cells, insertionOffsets, height } = collectionLayout(ids, columns,
        { id: ids[index], column: card.column, row, aspectRatio: .65 }, 104, 7, cards);
      assert.equal(insertionOffsets.length, 3);
      cards.forEach((card, i) => {
        const y = insertionOffsets[i];
        assert.ok(y + card.height <= height);
        if (i > 0) assert.ok(insertionOffsets[i - 1] + cards[i - 1].height + 7 <= y);
        const sharingColumns = cells.filter(tile => tile.column < card.column + card.span && tile.column + tile.span > card.column);
        for (const tile of sharingColumns) {
          assert.ok(tile.y + tile.height + 7 <= y + .001 || tile.y >= y + card.height + 7 - .001);
        }
      });
    }
  }
});
