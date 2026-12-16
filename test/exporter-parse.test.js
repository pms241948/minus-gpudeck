import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseComputeApps, parseGpuIndex, parsePasswd, parsePmon, parseUid, renderMetrics, summarizeCommand } from '../exporter/parse.js';

test('parseComputeApps reads uuid, pid, name and memory', () => {
  const apps = parseComputeApps(
    [
      'GPU-5f1c1a2e-1111-2222-3333-444455556666, 41822, /usr/bin/python3.11, 73412',
      'GPU-5f1c1a2e-1111-2222-3333-444455556666, 51007, /opt/a,b/server, 1024',
      'GPU-9b8d7c6a-aaaa-bbbb-cccc-ddddeeeeffff, 902, [Not Found], [N/A]',
      '',
    ].join('\n'),
  );
  assert.deepEqual(apps, [
    { gpuUuid: 'GPU-5f1c1a2e-1111-2222-3333-444455556666', pid: 41822, name: '/usr/bin/python3.11', memMiB: 73412 },
    { gpuUuid: 'GPU-5f1c1a2e-1111-2222-3333-444455556666', pid: 51007, name: '/opt/a,b/server', memMiB: 1024 },
    { gpuUuid: 'GPU-9b8d7c6a-aaaa-bbbb-cccc-ddddeeeeffff', pid: 902, name: '', memMiB: null },
  ]);
});

test('parseComputeApps returns nothing when no process uses a GPU', () => {
  assert.deepEqual(parseComputeApps('\n'), []);
});

test('parseGpuIndex maps index to uuid', () => {
  const map = parseGpuIndex('0, GPU-aaa\n1, GPU-bbb\n');
  assert.equal(map.get('0'), 'GPU-aaa');
  assert.equal(map.get('1'), 'GPU-bbb');
});

test('parsePmon finds columns by header, across driver versions', () => {
  const older = [
    '# gpu        pid  type    sm   mem   enc   dec   command',
    '# Idx          #   C/G     %     %     %     %   name',
    '    0      41822     C    97    41     -     -   python3.11',
    '    1          -     -     -     -     -     -   -',
  ].join('\n');
  assert.deepEqual([...parsePmon(older)], [['0/41822', 97]]);

  const newer = [
    '# gpu         pid   type     sm    mem    enc    dec    jpg    ofa     fb   ccpm    command ',
    '# Idx           #    C/G      %      %      %      %      %      %     MB     MB    name ',
    '    0      41822     C     88     40      -      -      -      -  73412      0    python3.11',
    '    0      51007     C      -      -      -      -      -      -   1024      0    server',
    '    2        902     C      5      1      -      -      -      -    512      0    tritonserver',
  ].join('\n');
  assert.deepEqual([...parsePmon(newer)], [['0/41822', 88], ['2/902', 5]]);
});

test('parseUid reads the real UID from /proc/<pid>/status', () => {
  assert.equal(parseUid('Name:\tpython\nUmask:\t0022\nUid:\t1001\t1002\t1002\t1002\nGid:\t100\t100\t100\t100\n'), 1001);
  assert.equal(parseUid('Uid:\t0\t0\t0\t0\n'), 0);
  assert.equal(parseUid(''), null);
});

test('parsePasswd maps UIDs to names and ignores broken lines', () => {
  const users = parsePasswd(['root:x:0:0:root:/root:/bin/bash', '# comment', 'dana:x:1001:100:Dana:/home/dana:/bin/zsh', 'alias:x:1001:100::/home/alias:/bin/sh', 'broken', ''].join('\n'));
  assert.equal(users.get(0), 'root');
  assert.equal(users.get(1001), 'dana'); // the first entry for a UID wins, as getpwuid does
  assert.equal(users.size, 2);
});

test('summarizeCommand keeps the script, drops other arguments', () => {
  const nul = (...args) => args.join('\0') + '\0';
  assert.equal(summarizeCommand(nul('/usr/bin/python3.11', '-u', '/workspace/train.py', '--hf-token', 'hf_secret')), 'python3.11 train.py');
  assert.equal(summarizeCommand(nul('python', '-m', 'vllm.entrypoints.openai.api_server', '--api-key', 'sk-secret')), 'python -m vllm.entrypoints.openai.api_server');
  assert.equal(summarizeCommand(nul('java', '-Xmx8g', '-jar', '/opt/app/server.jar', '--password=x')), 'java -jar server.jar');
  assert.equal(summarizeCommand(nul('python', '-c', 'import os; token = "secret"')), 'python -c');
  assert.equal(summarizeCommand(nul('/opt/tritonserver/bin/tritonserver', '--model-repository=s3://key:secret@bucket')), 'tritonserver');
});

test('summarizeCommand falls back to the nvidia-smi name', () => {
  assert.equal(summarizeCommand('', '/usr/bin/blender'), 'blender');
  assert.equal(summarizeCommand('', ''), '');
});

test('renderMetrics escapes label values and skips missing readings', () => {
  const text = renderMetrics(
    [
      { gpuUuid: 'GPU-aaa', pid: 7, command: 'python "x"\\y', user: 'dana', memBytes: 1048576, util: null },
      { gpuUuid: 'GPU-aaa', pid: 8, command: 'srv', user: '', memBytes: null, util: 12 },
    ],
    { host: 'gpu-01', up: true, collectedAt: 1700000000 },
  );
  assert.match(text, /gpudeck_process_gpu_memory_bytes\{gpu_uuid="GPU-aaa",pid="7",command="python \\"x\\"\\\\y",user="dana",host="gpu-01"\} 1048576\n/);
  assert.doesNotMatch(text, /gpudeck_process_gpu_memory_bytes\{[^}]*pid="8"/);
  assert.match(text, /gpudeck_process_gpu_util_percent\{[^}]*pid="8"[^}]*\} 12\n/);
  assert.doesNotMatch(text, /gpudeck_process_gpu_util_percent\{[^}]*pid="7"/);
  assert.match(text, /gpudeck_process_exporter_up\{host="gpu-01"\} 1\n/);
});
