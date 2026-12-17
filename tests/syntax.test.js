// Every script of the app must at least parse (app.js and floodmap.js are not loaded by the other tests).
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'app', 'src', 'main', 'assets');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
  test('the app script ' + f + ' parses', () => {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', path.join(dir, f)], { stdio: 'pipe' }));
  });
}
