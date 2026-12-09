// Unit tests for lib/cite.js:  node test/cite.mjs
import assert from 'assert/strict';
import { cite, splitName } from '../extension/lib/cite.js';

const accessed = new Date(2026, 11, 8);
const one = { title: 'How lighthouses work', authors: [{ name: 'Ada King Lovelace' }], site: 'The Example Times', published: '2024-03-05T10:00:00Z', url: 'https://example.com/lighthouses', accessed };
const two = { ...one, authors: [{ name: 'Ada Lovelace' }, { name: 'Charles Babbage' }] };
const three = { ...one, authors: [{ name: 'Ada Lovelace' }, { name: 'Charles Babbage' }, { name: 'Mary Somerville' }] };
const none = { title: 'Lighthouse', authors: [], site: 'Wikipedia', published: '', url: 'https://en.wikipedia.org/wiki/Lighthouse', accessed };

const t = (m, s) => cite(m, s).text;
assert.deepEqual(splitName({ name: 'Ludwig van Beethoven' }), { first: 'Ludwig', last: 'van Beethoven' });
assert.deepEqual(splitName({ name: 'Lovelace, Ada' }), { first: 'Ada', last: 'Lovelace' });

assert.equal(t(one, 'apa'), 'Lovelace, A. K. (2024, March 5). How lighthouses work. The Example Times. https://example.com/lighthouses');
assert.equal(t(two, 'apa'), 'Lovelace, A., & Babbage, C. (2024, March 5). How lighthouses work. The Example Times. https://example.com/lighthouses');
assert.equal(t(none, 'apa'), 'Lighthouse. (n.d.). Wikipedia. https://en.wikipedia.org/wiki/Lighthouse');
assert.match(cite(one, 'apa').html, /<i>How lighthouses work<\/i>\./);

assert.equal(t(one, 'mla'), 'Lovelace, Ada King. “How lighthouses work.” The Example Times, 5 Mar. 2024, example.com/lighthouses.');
assert.equal(t(two, 'mla'), 'Lovelace, Ada, and Charles Babbage. “How lighthouses work.” The Example Times, 5 Mar. 2024, example.com/lighthouses.');
assert.equal(t(three, 'mla'), 'Lovelace, Ada, et al. “How lighthouses work.” The Example Times, 5 Mar. 2024, example.com/lighthouses.');
assert.equal(t(none, 'mla'), '“Lighthouse.” Wikipedia, en.wikipedia.org/wiki/Lighthouse. Accessed 8 Dec. 2026.');
assert.match(cite(one, 'mla').html, /<i>The Example Times<\/i>/);

assert.equal(t(one, 'chicago'), 'Lovelace, Ada King. “How lighthouses work.” The Example Times. Published March 5, 2024. https://example.com/lighthouses.');
assert.equal(t(two, 'chicago'), 'Lovelace, Ada, and Charles Babbage. “How lighthouses work.” The Example Times. Published March 5, 2024. https://example.com/lighthouses.');
assert.equal(t(none, 'chicago'), '“Lighthouse.” Wikipedia. Accessed December 8, 2026. https://en.wikipedia.org/wiki/Lighthouse.');

// organisation author equal to the site isn't repeated; question-mark titles keep their mark
const org = { title: 'Is it safe?', authors: [{ name: 'BBC', org: true }], site: 'BBC', published: '2025', url: 'https://bbc.com/x', accessed };
assert.equal(t(org, 'apa'), 'BBC. (2025). Is it safe? https://bbc.com/x');
assert.equal(t(org, 'mla'), '“Is it safe?” BBC, 2025, bbc.com/x.');
console.log('cite: all passed');
