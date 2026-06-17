#!/usr/bin/env node

const { execSync } = require('child_process');
const chalk = require('chalk');

const PLATFORM = process.platform;

function findPidByPort(port) {
  let stdout;
  if (PLATFORM === 'darwin' || PLATFORM === 'linux') {
    stdout = execSync(`lsof -ti :${port}`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
    return [...new Set(stdout.trim().split('\n').filter(Boolean).map(Number))];
  } else if (PLATFORM === 'win32') {
    stdout = execSync('netstat -ano', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
    const pids = new Set();
    for (const line of stdout.split('\n')) {
      const match = line.trim().match(new RegExp(`(?:\\d+\\.\\d+\\.\\d+\\.\\d+|\\[.*?\\]):${port}\\s+.*?(\\d+)\\s*$`));
      if (match) pids.add(Number(match[1]));
    }
    return [...pids];
  }
  throw new Error(`Unsupported platform: ${PLATFORM}`);
}

function getProcessName(pid) {
  try {
    if (PLATFORM === 'darwin' || PLATFORM === 'linux') {
      return execSync(`ps -p ${pid} -o comm=`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    } else if (PLATFORM === 'win32') {
      const out = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
      return out.split(',')[0]?.replace(/"/g, '') || '';
    }
  } catch {
    return '';
  }
}

function killProcess(pid) {
  if (PLATFORM === 'darwin' || PLATFORM === 'linux') {
    execSync(`kill -9 ${pid}`, { stdio: ['pipe', 'pipe', 'pipe'] });
  } else if (PLATFORM === 'win32') {
    execSync(`taskkill /F /PID ${pid}`, { stdio: ['pipe', 'pipe', 'pipe'] });
  }
}

function killPort(port) {
  const portNum = parseInt(port, 10);

  if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
    console.log(chalk.red(`\n[Kill-Port] Error: Invalid port number "${port}". Must be between 1 and 65535.\n`));
    process.exit(1);
  }

  let pids;
  try {
    pids = findPidByPort(portNum);
  } catch (err) {
    const stderr = (err.stderr || '').toLowerCase();
    if (err.code === 'ENOENT') {
      console.log(chalk.red(`\n[Kill-Port] Error: lsof not found. Please install it first.\n`));
    } else if (err.status === 1 && stderr.includes('permission denied')) {
      console.log(chalk.red(`\n[Kill-Port] Error: Permission denied. Try running with sudo.\n`));
    } else if (err.status === 1) {
      console.log(chalk.green(`\n[Kill-Port] Port ${portNum} is not in use.\n`));
    } else {
      console.log(chalk.yellow(`\n[Kill-Port] Port ${portNum} is not in use.\n`));
    }
    process.exit(0);
  }

  if (!pids || pids.length === 0) {
    console.log(chalk.green(`\n[Kill-Port] Port ${portNum} is not in use.\n`));
    process.exit(0);
  }

  let hasError = false;
  for (const pid of pids) {
    const name = getProcessName(pid);
    const displayName = name ? ` (${name})` : '';
    console.log(chalk.yellow(`[Kill-Port] Port ${portNum} occupied by process ${pid}${displayName}`));
    try {
      killProcess(pid);
      console.log(chalk.green(`[Kill-Port] Process ${pid} killed successfully`));
    } catch (err) {
      hasError = true;
      console.log(chalk.red(`[Kill-Port] Failed to kill process ${pid}: ${err.message}`));
    }
  }
  console.log('');
  process.exit(hasError ? 1 : 0);
}

module.exports = { killPort };
