// Carrega o bundle com um "obsidian" falso e confere que o plugin e seus métodos existem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { createRequire } from 'node:module';

const stub = () => class { constructor() {} };
const fake = { moment: () => ({}), debounce: (f) => f, Platform: {} };
for (const k of ['Plugin', 'ItemView', 'Modal', 'FuzzySuggestModal', 'SuggestModal', 'PluginSettingTab', 'MarkdownRenderChild', 'Setting', 'Notice', 'Component', 'Menu', 'TFile', 'TFolder']) fake[k] = stub();
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'obsidian' ? fake : origLoad.call(this, req, ...rest); };
const require = createRequire(import.meta.url);

export function protoMethods(C) { return Object.getOwnPropertyNames(C.prototype).filter((k) => k !== 'constructor').sort(); }
export function loadPlugin(file) { const m = require(file); return m.default || m; }

test('bundle carrega e expõe o plugin', () => {
  const P = loadPlugin('../main.js');
  for (const k of ['onload', 'runSync', 'syncCalendars', 'createTaskNote', 'calendarStatusText', 'syncStatusText']) assert.equal(typeof P.prototype[k], 'function', k);
  if (process.env.ORIG_MAIN) {
    const O = loadPlugin(process.env.ORIG_MAIN);
    assert.deepEqual(protoMethods(P).filter((k) => k !== 'calendarStatusText'), protoMethods(O));
  }
});
