// Pure parsing and formatting for the process exporter, kept apart from the
// I/O so it can be tested without a GPU.

const NA = /^\[?(n\/a|not supported|not found|unknown error|insufficient permissions)\]?$/i;

function field(raw) {
  const v = (raw ?? '').trim();
  return NA.test(v) || v === '-' ? null : v;
}

function number(raw) {
  const v = field(raw);
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Output of:
 *   nvidia-smi --query-compute-apps=gpu_uuid,pid,process_name,used_memory --format=csv,noheader,nounits
 */
export function parseComputeApps(text) {
  const apps = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    // The process name can contain commas; the other three fields cannot.
    const parts = line.split(',');
    if (parts.length < 4) continue;
    const gpuUuid = field(parts[0]);
    const pid = number(parts[1]);
    if (!gpuUuid || pid === null) continue;
    apps.push({
      gpuUuid,
      pid,
      name: field(parts.slice(2, -1).join(',')) || '',
      memMiB: number(parts[parts.length - 1]),
    });
  }
  return apps;
}

/** Output of: nvidia-smi --query-gpu=index,uuid --format=csv,noheader. Returns index -> uuid. */
export function parseGpuIndex(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const [index, uuid] = line.split(',').map((s) => s.trim());
    if (index !== '' && uuid) map.set(index, uuid);
  }
  return map;
}

/**
 * Output of: nvidia-smi pmon -c 1 -s um
 * The column set differs between driver versions, so columns are located by
 * the header line. Returns "gpuIndex/pid" -> SM utilization percent.
 */
export function parsePmon(text) {
  const util = new Map();
  let columns = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('#')) {
      const names = line.slice(1).trim().split(/\s+/);
      if (names.includes('gpu') && names.includes('pid')) columns = names;
      continue;
    }
    if (!columns || !line.trim()) continue;
    const cells = line.trim().split(/\s+/);
    const gpu = cells[columns.indexOf('gpu')];
    const pid = number(cells[columns.indexOf('pid')]);
    const sm = columns.includes('sm') ? number(cells[columns.indexOf('sm')]) : null;
    if (pid === null || sm === null) continue;
    util.set(`${gpu}/${pid}`, sm);
  }
  return util;
}

/** The real UID of a process, from the content of /proc/<pid>/status. */
export function parseUid(text) {
  const match = text.match(/^Uid:\s+(\d+)/m);
  return match ? Number(match[1]) : null;
}

/** uid -> user name, from the content of a passwd file. */
export function parsePasswd(text) {
  const users = new Map();
  for (const line of text.split('\n')) {
    const [name, , uid] = line.split(':');
    if (name && uid !== undefined && /^\d+$/.test(uid) && !users.has(Number(uid))) users.set(Number(uid), name);
  }
  return users;
}

const INTERPRETERS = /^(python[\d.]*|pypy[\d.]*|node|nodejs|deno|bun|bash|sh|zsh|ruby|perl|java|Rscript|julia|php|lua)$/;
const basename = (path) => path.split('/').filter(Boolean).pop() || path;

/**
 * A short, safe name for a process: the executable, plus the script or module
 * when it is an interpreter. Other arguments are dropped on purpose, since
 * command lines often carry tokens and passwords.
 *
 * @param {string} cmdline  content of /proc/<pid>/cmdline (NUL separated)
 * @param {string} fallback process name reported by nvidia-smi
 */
export function summarizeCommand(cmdline, fallback = '') {
  const args = cmdline.split('\0').filter(Boolean);
  if (!args.length) return basename(fallback);
  const exe = basename(args[0]);
  if (!INTERPRETERS.test(exe)) return exe.slice(0, 80);
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if ((arg === '-m' || arg === '-jar') && args[i + 1]) {
      return `${exe} ${arg} ${arg === '-jar' ? basename(args[i + 1]) : args[i + 1]}`.slice(0, 80);
    }
    if (arg === '-c' || arg === '-e') return `${exe} ${arg}`; // inline code: do not echo it
    if (arg.startsWith('-')) continue;
    return `${exe} ${basename(arg)}`.slice(0, 80);
  }
  return exe;
}

const escapeLabel = (value) => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

function labels(pairs) {
  return Object.entries(pairs)
    .map(([k, v]) => `${k}="${escapeLabel(v ?? '')}"`)
    .join(',');
}

/**
 * Prometheus text exposition for the collected processes.
 * @param {Array<object>} processes  { gpuUuid, pid, command, user, memBytes, util }
 * @param {{ host: string, up: boolean, collectedAt: number }} meta
 */
export function renderMetrics(processes, meta) {
  const lines = [
    '# HELP gpudeck_process_gpu_memory_bytes GPU memory held by a process.',
    '# TYPE gpudeck_process_gpu_memory_bytes gauge',
  ];
  const labelsOf = (p) => labels({ gpu_uuid: p.gpuUuid, pid: p.pid, command: p.command, user: p.user, host: meta.host });
  for (const p of processes) {
    if (p.memBytes !== null) lines.push(`gpudeck_process_gpu_memory_bytes{${labelsOf(p)}} ${p.memBytes}`);
  }
  lines.push(
    '# HELP gpudeck_process_gpu_util_percent GPU compute utilization of a process over the last sample period.',
    '# TYPE gpudeck_process_gpu_util_percent gauge',
  );
  for (const p of processes) {
    if (p.util !== null) lines.push(`gpudeck_process_gpu_util_percent{${labelsOf(p)}} ${p.util}`);
  }
  lines.push(
    '# HELP gpudeck_process_exporter_up Whether the last nvidia-smi run succeeded.',
    '# TYPE gpudeck_process_exporter_up gauge',
    `gpudeck_process_exporter_up{${labels({ host: meta.host })}} ${meta.up ? 1 : 0}`,
    '# HELP gpudeck_process_exporter_last_collect_timestamp_seconds When processes were last collected.',
    '# TYPE gpudeck_process_exporter_last_collect_timestamp_seconds gauge',
    `gpudeck_process_exporter_last_collect_timestamp_seconds{${labels({ host: meta.host })}} ${meta.collectedAt}`,
  );
  return `${lines.join('\n')}\n`;
}
