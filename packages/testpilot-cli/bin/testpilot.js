#!/usr/bin/env node
const { mkdirSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve, dirname, basename, relative } = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const CONFIG = 'testpilot.config.json';
const MAX_LOG_CHARS = 50_000;
const fail = (message) => { process.stderr.write(`TestPilot: ${message}\n`); process.exitCode = 1; };
const parse = (args) => Object.fromEntries(args.filter((arg) => arg.startsWith('--')).map((arg) => { const [key, value = 'true'] = arg.slice(2).split('='); return [key, value]; }));
const configPath = (root) => resolve(root, CONFIG);
const readConfig = (root) => { try { return JSON.parse(readFileSync(configPath(root), 'utf8')); } catch { throw new Error(`Missing or invalid ${CONFIG}. Run 'testpilot init' first.`); } };
const safeCommand = (command) => Array.isArray(command) && command.length > 0 && command.every((part) => typeof part === 'string' && part.length > 0 && !/[|;&`$<>\r\n]/.test(part)) && !command[0].includes('/') && !command[0].includes('\\');
const clip = (text) => text.length > MAX_LOG_CHARS ? `${text.slice(0, MAX_LOG_CHARS)}\n[truncated]` : text;

function init(root) {
  const path = configPath(root); if (existsSync(path)) return fail(`${CONFIG} already exists.`);
  const config = { version: 1, adapter: 'node-test-command', image: 'node:22-alpine', testCommand: ['npm', 'test'], timeoutSeconds: 120, memoryMb: 512, cpuCount: 1, datasetMountPath: '/input/dataset', datasetEnvironmentVariable: 'TESTPILOT_DATASET' };
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n'); process.stdout.write(`Created ${path}\nEdit testCommand before running tests.\n`);
}

function run(root, options) {
  const config = readConfig(root); const dataset = options.dataset ? resolve(root, options.dataset) : null;
  if (!dataset || !existsSync(dataset)) throw new Error('Use --dataset=relative/or/absolute/path to an existing CSV or JSON artifact.');
  if (config.adapter !== 'node-test-command' || !safeCommand(config.testCommand)) throw new Error('Only a safe node-test-command adapter with a command array is supported.');
  const packageJson = resolve(root, 'package.json'); if (!existsSync(packageJson)) throw new Error('The supported adapter requires package.json in the project root.');
  const timeout = Math.min(Math.max(Number(config.timeoutSeconds) || 120, 5), 600);
  const startedAt = new Date().toISOString(); const start = process.hrtime.bigint();
  const datasetMountPath = config.datasetMountPath || '/input/dataset'; const datasetEnvironmentVariable = config.datasetEnvironmentVariable || 'TESTPILOT_DATASET';
  if (!/^[A-Z_][A-Z0-9_]*$/.test(datasetEnvironmentVariable)) throw new Error('datasetEnvironmentVariable must be a safe uppercase environment variable name.');
  const args = ['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '128', '--memory', `${Math.min(Math.max(Number(config.memoryMb) || 512, 128), 2048)}m`, '--cpus', String(Math.min(Math.max(Number(config.cpuCount) || 1, .25), 2)), '--workdir', '/workspace', '--env', `${datasetEnvironmentVariable}=${datasetMountPath}`, '--mount', `type=bind,source=${root},target=/workspace,readonly`, '--mount', `type=bind,source=${dataset},target=${datasetMountPath},readonly`, config.image || 'node:22-alpine', 'timeout', `${timeout}s`, ...config.testCommand];
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: (timeout + 15) * 1000, windowsHide: true });
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  const timedOut = result.error?.code === 'ETIMEDOUT';
  const report = { version: 'testpilot-run-v1', id: randomUUID(), adapter: config.adapter, status: timedOut ? 'timed_out' : result.status === 0 ? 'passed' : 'failed', startedAt, durationMs: Math.round(elapsedMs), dataset: { path: relative(root, dataset) || basename(dataset), mountPath: datasetMountPath, environmentVariable: datasetEnvironmentVariable }, command: config.testCommand, sandbox: { image: config.image || 'node:22-alpine', network: 'none', readOnlyProject: true, memoryMb: Math.min(Math.max(Number(config.memoryMb) || 512, 128), 2048), cpuCount: Math.min(Math.max(Number(config.cpuCount) || 1, .25), 2), pidsLimit: 128, timeoutSeconds: timeout }, expected: 'Configured project test command exits with code 0.', actual: { exitCode: result.status, signal: result.signal, stderr: clip(result.stderr || ''), stdout: clip(result.stdout || ''), error: result.error?.message }, classification: timedOut ? 'resource_limit' : result.status === 0 ? 'confirmed_pass' : 'confirmed_failure' };
  const outputDir = resolve(root, '.testpilot', 'runs'); mkdirSync(outputDir, { recursive: true }); const output = resolve(outputDir, `${report.id}.json`); writeFileSync(output, JSON.stringify(report, null, 2) + '\n'); process.stdout.write(`Run ${report.status}. Report: ${output}\n`); if (report.status !== 'passed') process.exitCode = 1;
}

function main() { const [command, ...rest] = process.argv.slice(2); const root = process.cwd(); try { if (command === 'init') init(root); else if (command === 'run') run(root, parse(rest)); else if (command === 'report') { const path = rest[0] ? resolve(root, rest[0]) : null; if (!path || !existsSync(path)) throw new Error('Use: testpilot report path/to/run.json'); process.stdout.write(readFileSync(path, 'utf8')); } else process.stdout.write('Usage: testpilot <init|run|report> [options]\n'); } catch (error) { fail(error.message); } }
main();
