import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultProductShortName } from '../../shared/productShortName.js';
test('default short name is the capital first letter of each word, skipping the unit after a quantity', () => {
    assert.equal(defaultProductShortName('Chicken Tikka 12 Pcs'), 'CT1');
    assert.equal(defaultProductShortName('paneer butter masala'), 'PBM');
    assert.equal(defaultProductShortName('  Masala   Dosa  '), 'MD');
    assert.equal(defaultProductShortName('Cold Coffee 500 ml'), 'CC5');
    assert.equal(defaultProductShortName('Veg-Fried Rice (Half)'), 'VFRH');
    assert.equal(defaultProductShortName('Pcs Special'), 'PS');
    assert.equal(defaultProductShortName('Pizza 7 Inch Cheese'), 'P7C');
    assert.equal(defaultProductShortName('$$$'), '');
});
//# sourceMappingURL=productShortName.test.js.map