#!/usr/bin/env node

const path = require('path');
const fs = require('fs');
const net = require('net');
const readline = require('readline');
const express = require('express');
const chalk = require('chalk');
const { Command } = require('commander');
const { createProxyMiddleware } = require('http-proxy-middleware');
const { killPort } = require('./kill-port');

const program = new Command();

program
  .name('proxy')
  .version('1.0.0')
  .description('A simple local server with proxy support')
  .option('-d, --dir <path>', 'Directory to serve (default: current directory)', '.')
  .option('-p, --port <number>', 'Port to listen on (default: 5555)', '5555')
  .option('--proxy-config <path>', 'Path to proxy configuration file', 'proxy.config.js')
  .option('-o, --open', 'Open browser automatically', false)
  .option('--https', 'Enable HTTPS with local trusted certificate', false)
  .option('--spa', 'Enable SPA mode (fallback to index.html)', false)
  .action(() => { startServer(); });

program
  .command('kill <port>')
  .description('Kill process occupying a port')
  .action(killPort);

program.parse();

function createDefaultProxyConfig(proxyConfigPath) {
  const defaultConfig = `module.exports = {
  proxies: [
    {
      prefix: '/api',
      target: 'http://192.168.1.116:6010/api',
      rewrite: path => path.replace(/^\\/api/, ''),
      changeOrigin: true
    }
  ],
  server: {
    port: 5555,
    openBrowser: false
  }
};
`;
  fs.writeFileSync(proxyConfigPath, defaultConfig);
  console.log(chalk.yellow(`\n[!] Proxy config file created: ${proxyConfigPath}`));
  console.log(chalk.blue('Please edit this file to configure your proxy rules, then restart the server.\n'));
}

async function promptUser(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  return new Promise((resolve) => {
    rl.question(chalk.yellow(question), (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

async function loadProxyConfig(proxyConfigPath) {
  if (!fs.existsSync(proxyConfigPath)) {
    const answer = await promptUser('[?] 未检测到代理配置文件，是否生成代理配置 y/n: ');
    if (answer === 'y' || answer === 'yes') {
      createDefaultProxyConfig(proxyConfigPath);
      delete require.cache[require.resolve(proxyConfigPath)];
      try {
        const config = require(proxyConfigPath);
        return config;
      } catch (err) {
        console.log(chalk.red(`\n[Error] Failed to load proxy config: ${err.message}`));
        console.log(chalk.yellow('Using empty proxy configuration.\n'));
        return { proxies: [], server: {} };
      }
    } else {
      console.log(chalk.blue('[!] 跳过代理配置文件生成，将以无代理模式启动服务器\n'));
      return { proxies: [], server: {} };
    }
  }
  try {
    const config = require(proxyConfigPath);
    return config;
  } catch (err) {
    console.log(chalk.red(`\n[Error] Failed to load proxy config: ${err.message}`));
    console.log(chalk.yellow('Using empty proxy configuration.\n'));
    return { proxies: [], server: {} };
  }
}

function checkPort(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port);
  });
}

async function findAvailablePort(startPort, maxPort = 65535) {
  for (let port = startPort; port <= maxPort; port++) {
    const isAvailable = await checkPort(port);
    if (isAvailable) {
      return port;
    }
  }
  return null;
}

async function startServer() {
  const options = program.opts();
  const serveDir = path.resolve(options.dir);
  const proxyConfigPath = path.join(serveDir, options.proxyConfig);
  const app = express();

  const config = await loadProxyConfig(proxyConfigPath);
  const proxies = config.proxies || [];
  const serverConfig = config.server || {};

  const cliPort = parseInt(options.port);
  const configPort = serverConfig.port ? parseInt(serverConfig.port) : null;
  const effectiveInitialPort = cliPort || configPort || 5555;

  proxies.forEach(proxy => {
    app.use(
      proxy.prefix,
      createProxyMiddleware({
        target: proxy.target,
        changeOrigin: proxy.changeOrigin !== undefined ? proxy.changeOrigin : true,
        ws: proxy.ws !== undefined ? proxy.ws : true,
        pathRewrite: proxy.rewrite || ((path) => path.replace(new RegExp(`^${proxy.prefix}`), '')),
        ...(proxy.target.startsWith('https://') ? { secure: false } : {})
      })
    );
    console.log(chalk.green(`[Proxy] ${proxy.prefix} -> ${proxy.target}`));
  });

  app.use(express.static(serveDir));

  const indexPath = path.join(serveDir, 'index.html');
  const hasIndexHtml = fs.existsSync(indexPath);

  if (options.spa) {
    if (hasIndexHtml) {
      app.use((req, res, next) => {
        if (path.extname(req.path)) return next();
        res.sendFile(indexPath);
      });
    } else {
      console.log(chalk.yellow('[!] SPA mode enabled but index.html not found. Running in normal mode.'));
    }
  }

  app.get('*', (req, res) => {
    if (options.spa && hasIndexHtml) {
      return res.status(404).send('404 - Not Found');
    }
    if (hasIndexHtml) {
      res.sendFile(indexPath);
    } else {
      res.status(404).send('404 - Not Found');
    }
  });

  const availablePort = await findAvailablePort(effectiveInitialPort);

  if (!availablePort) {
    console.log(chalk.red('\n[Error] No available port found in range ' + effectiveInitialPort + '-65535'));
    process.exit(1);
  }

  if (availablePort !== effectiveInitialPort) {
    console.log(chalk.yellow(`\n[!] Port ${effectiveInitialPort} is occupied, using port ${availablePort} instead`));
  }

  const protocol = options.https ? 'https' : 'http';

  function onListen() {
    const url = `${protocol}://localhost:${availablePort}`;
    console.log('\n' + '='.repeat(50));
    console.log(chalk.bold.green('Server started successfully!'));
    console.log('='.repeat(50));
    console.log(chalk.blue('Serving directory:'), chalk.white(serveDir));
    console.log(chalk.blue('Server URL:'), chalk.white.bold(url));
    console.log(chalk.blue('Proxy rules:'), proxies.length > 0 ? chalk.green(`${proxies.length} configured`) : chalk.yellow('None'));
    console.log(chalk.blue('HTTPS:'), options.https ? chalk.green('enabled') : chalk.yellow('disabled'));
    console.log(chalk.blue('SPA mode:'), options.spa ? chalk.green('enabled') : chalk.yellow('disabled'));
    console.log('='.repeat(50) + '\n');

    const shouldOpenBrowser = options.open || serverConfig.openBrowser;
    if (shouldOpenBrowser) {
      const { exec } = require('child_process');
      const command = process.platform === 'win32' ? `start ${url}` :
                      process.platform === 'darwin' ? `open ${url}` :
                      `xdg-open ${url}`;
      exec(command);
    }
  }

  if (options.https) {
    const https = require('https');
    const { ensureCertificates } = require('./https');
    const { key, cert } = ensureCertificates();
    https.createServer({ key, cert }, app).listen(availablePort, onListen);
  } else {
    app.listen(availablePort, onListen);
  }
}
