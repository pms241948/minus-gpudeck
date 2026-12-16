// minus-gpudeck process exporter: runs on each GPU server and publishes which
// processes hold GPU memory, as Prometheus metrics. dcgm-exporter reports the
// GPUs themselves; this adds the PID, the owner, the command and the memory of
// each process on them.
//
// It runs nvidia-smi, so it needs the NVIDIA driver tools. In a container it
// also needs the host's PID namespace, or nvidia-smi lists nothing.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { promisify } from 'node:util';

import { parseComputeApps, parseGpuIndex, parsePasswd, parsePmon, parseUid, renderMetrics, summarizeCommand } from './parse.js';

const run = promisify(execFile);
const MIB = 1024 * 1024;

const config = {
  port: Number(process.env.PORT || 9101),
  // The name the dashboard shows. It should equal the hostname label of the
  // dcgm-exporter series from the same server.
  host: process.env.HOST_NAME || process.env.NODE_NAME || hostname(),
  intervalMs: Math.max(5, Number(process.env.INTERVAL_SECONDS || 15)) * 1000,
  procRoot: process.env.PROC_ROOT || '/proc',
  // Where to look user names up. In a container, mount the host's /etc/passwd
  // and point this at it; without a match the numeric UID is reported.
  passwdFile: process.env.PASSWD_FILE || '/etc/passwd',
  nvidiaSmi: process.env.NVIDIA_SMI || 'nvidia-smi',
  // Per-process utilization needs one more nvidia-smi run that samples for about a second.
  collectUtil: (process.env.COLLECT_UTIL || 'true') !== 'false',
};

async function smi(args) {
  const { stdout } = await run(config.nvidiaSmi, args, { timeout: 15_000, maxBuffer: 8 * MIB });
  return stdout;
}

let exposition = renderMetrics([], { host: config.host, up: false, collectedAt: 0 });

async function describeProcess(pid, fallbackName, users) {
  const read = (file) => readFile(`${config.procRoot}/${pid}/${file}`, 'utf8').catch(() => '');
  const [cmdline, status] = await Promise.all([read('cmdline'), read('status')]);
  const uid = parseUid(status);
  return {
    command: summarizeCommand(cmdline, fallbackName),
    user: uid === null ? '' : users.get(uid) || String(uid),
  };
}

async function collect() {
  let apps;
  try {
    apps = parseComputeApps(await smi(['--query-compute-apps=gpu_uuid,pid,process_name,used_memory', '--format=csv,noheader,nounits']));
  } catch (err) {
    console.error(`nvidia-smi failed: ${err.message.split('\n')[0]}`);
    exposition = renderMetrics([], { host: config.host, up: false, collectedAt: Math.floor(Date.now() / 1000) });
    return;
  }

  const utilByUuid = new Map();
  if (config.collectUtil && apps.length) {
    try {
      const [index, pmon] = await Promise.all([smi(['--query-gpu=index,uuid', '--format=csv,noheader']), smi(['pmon', '-c', '1', '-s', 'um'])]);
      const uuidByIndex = parseGpuIndex(index);
      for (const [key, value] of parsePmon(pmon)) {
        const [gpuIndex, pid] = key.split('/');
        const uuid = uuidByIndex.get(gpuIndex);
        if (uuid) utilByUuid.set(`${uuid}/${pid}`, value);
      }
    } catch {
      // Not every driver supports pmon; memory is still reported.
    }
  }

  const users = parsePasswd(await readFile(config.passwdFile, 'utf8').catch(() => ''));
  const described = new Map();
  await Promise.all([...new Set(apps.map((a) => a.pid))].map(async (pid) => {
    described.set(pid, await describeProcess(pid, apps.find((a) => a.pid === pid).name, users));
  }));

  const processes = apps.map((app) => ({
    gpuUuid: app.gpuUuid,
    pid: app.pid,
    command: described.get(app.pid).command,
    user: described.get(app.pid).user,
    memBytes: app.memMiB === null ? null : app.memMiB * MIB,
    util: utilByUuid.get(`${app.gpuUuid}/${app.pid}`) ?? null,
  }));
  exposition = renderMetrics(processes, { host: config.host, up: true, collectedAt: Math.floor(Date.now() / 1000) });
}

async function loop() {
  const started = Date.now();
  try {
    await collect();
  } catch (err) {
    console.error(err);
  }
  setTimeout(loop, Math.max(1000, config.intervalMs - (Date.now() - started)));
}

createServer((req, res) => {
  if (req.url === '/metrics') {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' }).end(exposition);
  } else if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
  } else {
    res.writeHead(404).end();
  }
}).listen(config.port, () => {
  console.log(`minus-gpudeck process exporter on :${config.port}/metrics (host ${config.host})`);
  loop();
});

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
