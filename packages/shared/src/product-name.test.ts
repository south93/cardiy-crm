import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeProductName as n } from './product-name';

test('chuẩn hoá tên sản phẩm: hoa chữ đầu, giữ size / mã / hãng / viết tắt', () => {
  assert.equal(n('LỐP MICHELIN 185/65R15 ENERGY XM2+ - THÁI LAN'), 'Lốp Michelin 185/65R15 energy XM2+ - Thái Lan');
  assert.equal(n('BÌNH ẮC QUY GS 45AH'), 'Bình ắc quy GS 45AH');
  assert.equal(n('Maxxis 155R12C 8PR UN999 (BEST SALE) - Thái Lan'), 'Maxxis 155R12C 8PR UN999 (best sale) - Thái Lan');
  assert.equal(n('Sailun 145/70R12 69S SH406 BHSL'), 'Sailun 145/70R12 69S SH406 BHSL');
  assert.equal(n('dầu máy CASTROL 5W-30  4L'), 'Dầu máy Castrol 5W-30 4L');
  assert.equal(n('THAY DẦU MÁY', null), 'Thay dầu máy');
  assert.equal(n('LỌC GIÓ ĐIỀU HOÀ TOYOTA VIOS'), 'Lọc gió điều hoà Toyota Vios');
  assert.equal(n('Lọc gió PERFECT Vios', 'Perfect'), 'Lọc gió Perfect Vios');
  assert.equal(n('LỐP BRIDGESTONE TURANZA T005 - INDO'), 'Lốp Bridgestone Turanza T005 - Indo');
  assert.equal(n('  '), '');
});
