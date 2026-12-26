const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const startup = readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');
const end = startup.indexOf('// ── Splash window');
assert.ok(end > 0);

function boot({ locked, onEvent, onExit }) {
  const imports = [];
  const app = { requestSingleInstanceLock: () => locked, exit: onExit, on: onEvent };
  const requireStub = (name) => {
    imports.push(name);
    if (name === 'electron') return { app };
    if (name.endsWith('ai-edition.cjs')) return { editionEnvironment: () => ({}) };
    return {};
  };
  const focus = vm.runInNewContext(
    `(function (require, process) { ${startup.slice(0, end)}
      return (main, splash) => { mainWindow = main; splashWindow = splash; };
    })`,
  )(requireStub, { env: {} });
  return { imports, focus };
}

test('a second KobeOS launch exits before loading any local services', () => {
  const exits = [];
  const { imports } = boot({ locked: false, onExit: code => exits.push(code), onEvent: () => assert.fail('registered duplicate lifecycle') });
  assert.deepEqual(exits, [0]);
  assert.deepEqual(imports, ['electron']);
});

test('a repeated launch restores and focuses the running main window without restarting it', () => {
  let raise;
  const { focus } = boot({
    locked: true,
    onExit: () => assert.fail('exited the primary instance'),
    onEvent: (name, listener) => { if (name === 'second-instance') raise = listener; },
  });
  const actions = [];
  focus({
    isDestroyed: () => false, isMinimized: () => true,
    restore: () => actions.push('restore'), show: () => actions.push('show'), focus: () => actions.push('focus'),
  });
  raise();
  assert.deepEqual(actions, ['restore', 'show', 'focus']);
});
