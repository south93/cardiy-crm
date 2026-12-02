import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeOrigin, originFromName } from './origin';

test('xuất xứ từ đuôi tên sản phẩm', () => {
  assert.equal(originFromName('Michelin 155/65R13 73T Energy XM 2+ - Thái Lan'), 'Thái Lan');
  assert.equal(originFromName('Maxxis 155R12C 8PR UN999 (BEST SALE) - Thái Lan'), 'Thái Lan');
  assert.equal(originFromName('Bridgestone 165/70R13 079S 150 Ecopia - Indo'), 'Indonesia');
  assert.equal(originFromName('Yokohama 155R13 8PR RY818 (BEST SALE) - Nhật'), 'Nhật Bản');
  assert.equal(originFromName('Kumho 145R13 88/86R PORTRAN KC55 8PR - Việt Nam'), 'Việt Nam');
  assert.equal(originFromName('Sailun 145/70R12 69S SH406 BHSL'), null);
  assert.equal(originFromName('Dầu máy 5W-30 - 4L'), null);
  assert.equal(originFromName(''), null);
});

test('chuẩn hoá tên nước', () => {
  assert.equal(normalizeOrigin('thai lan'), 'Thái Lan');
  assert.equal(normalizeOrigin(' Indo '), 'Indonesia');
  assert.equal(normalizeOrigin('Brazil'), 'Brazil');
  assert.equal(normalizeOrigin(''), null);
});
