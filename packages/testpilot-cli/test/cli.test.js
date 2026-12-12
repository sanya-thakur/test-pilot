const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = resolve(__dirname, '../bin/testpilot.js');
const invoke = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });

test('init writes a safe default local configuration', () => {
  const root = mkdtempSync(join(tmpdir(), 'testpilot-cli-'));
  try {
    const result = invoke(root, 'init');
    assert.equal(result.status, 0);
    const config = JSON.parse(readFileSync(join(root, 'testpilot.config.json'), 'utf8'));
    assert.equal(config.adapter, 'node-test-command');
    assert.equal(config.image, 'node:22-alpine');
    assert.deepEqual(config.testCommand, ['npm', 'test']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('run rejects a missing dataset before attempting execution', () => {
  const root = mkdtempSync(join(tmpdir(), 'testpilot-cli-'));
  try {
    invoke(root, 'init');
    const result = invoke(root, 'run', '--dataset=missing.csv');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /existing CSV or JSON artifact/);
    assert.equal(existsSync(join(root, '.testpilot')), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('runs a controlled fixture with Docker and writes a reproducible report', { skip: process.env.TESTPILOT_DOCKER_TESTS !== '1' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'testpilot-cli-'));
  try {
    invoke(root, 'init');
    writeFileSync(join(root, 'package.json'), '{"name":"fixture"}');
    writeFileSync(join(root, 'dataset.csv'), 'id\n1\n');
    const configPath = join(root, 'testpilot.config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    config.testCommand = ['node', '-e', 'process.exit(process.env.TESTPILOT_DATASET==="/input/dataset"?0:2)'];
    writeFileSync(configPath, JSON.stringify(config));
    const result = invoke(root, 'run', '--dataset=dataset.csv');
    assert.equal(result.status, 0, result.stderr);
    const reportPath = result.stdout.match(/Report: (.+)\n/)?.[1];
    assert.ok(reportPath);
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    assert.equal(report.status, 'passed');
    assert.equal(report.sandbox.network, 'none');
    assert.equal(report.sandbox.readOnlyProject, true);
    assert.equal(report.dataset.environmentVariable, 'TESTPILOT_DATASET');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
