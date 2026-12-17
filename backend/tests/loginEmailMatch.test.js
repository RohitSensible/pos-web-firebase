import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameLoginEmail } from '../src/loginEmailMatch.js';
test('login email comparison ignores casing on both entered and stored email', () => {
    assert.equal(sameLoginEmail('user@example.com', 'user@example.com'), true);
    assert.equal(sameLoginEmail('user@example.com', 'USER@EXAMPLE.COM'), true);
    assert.equal(sameLoginEmail('USER@EXAMPLE.COM', 'user@example.com'), true);
    assert.equal(sameLoginEmail('User@Example.com', 'uSeR@example.com'), true);
    assert.equal(sameLoginEmail('other@example.com', 'user@example.com'), false);
    assert.equal(sameLoginEmail(undefined, 'user@example.com'), false);
});
//# sourceMappingURL=loginEmailMatch.test.js.map