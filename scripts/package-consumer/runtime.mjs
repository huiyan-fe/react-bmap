import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import * as esm from '@baidumap/react-bmap';

const name = '@baidumap/react-bmap';
const require = createRequire(import.meta.url);
assert.equal(typeof window, 'undefined');
assert.match(import.meta.resolve(name), /\/dist\/index\.js$/);
assert.match(require.resolve(name), /[/\\]dist[/\\]index\.cjs$/);
const cjs = require(name);
assert.equal(require(`${name}/package.json`).name, name);
assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort());
for (const api of [esm, cjs]) {
  assert.ok(api.Map);
  assert.equal(typeof api.useGeocoder, 'function');
  const tree = createElement(api.BMapProvider, { ak: 'unused', fallback: 'loading-map' }, createElement(api.Map));
  assert.match(renderToString(tree), /loading-map/);
}
