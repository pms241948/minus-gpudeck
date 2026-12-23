// UI strings. To add a language, add a block here and an <option> in index.html.

const messages = {
  en: {
    language: 'Language',
    'source.prometheus': 'Prometheus',
    'source.mock': 'Simulated data',
    'source.loading': 'Connecting',
    'source.failed': 'Connection lost',

    'motion.label': 'Effects',
    'motion.off': 'Effects: off',
    'motion.full': 'Effects: full',
    'motion.reduced': 'Off, because your system asks for reduced motion',
    'flow.title': 'Request flow',
    'flow.waiting': 'Waiting',
    'flow.limit': 'One place for each waiting request; a model is flagged from {limit}',
    'flow.running': 'Running, one dot per request',
    'flow.rate': 'Output',

    'range.label': 'Range',
    'range.15m': '15 min',
    'range.1h': '1 hour',
    'range.6h': '6 hours',
    'range.24h': '24 hours',
    'span.min': '{n} min',
    'span.sec': '{n} s',

    'kpi.util': 'GPU utilization',
    'kpi.util.sub': '{active} of {gpus} GPUs active',
    'kpi.mem': 'GPU memory',
    'kpi.mem.sub': '{pct} in use',
    'kpi.power': 'Power',
    'kpi.power.sub': '{watts} per GPU',
    'kpi.temp': 'Hottest GPU',
    'kpi.temp.hot': '{n} at or above {limit}',
    'kpi.temp.ok': 'limit {limit}',
    'kpi.output': 'Output tokens',
    'kpi.output.sub': 'input {rate} tok/s',
    'kpi.running': 'Requests running',
    'kpi.running.sub': '{rate} finished per second',
    'kpi.waiting': 'Requests waiting',
    'kpi.waiting.queued': '{n} of {models} models at {limit} or more',
    'kpi.waiting.ok': 'no model at {limit} or more',
    'kpi.ttft': 'First token p95, slowest model',

    'state.free': 'Free',
    'state.active': 'Active',
    'state.idle': 'Idle',
    'state.hot': 'Hot',

    'servers.title': 'GPU servers',
    'fleet.focus': 'Show {host}',
    'fleet.cells.util': 'GPUs, utilization %',
    'fleet.cells.mem': 'GPUs, memory in use %',
    'fleet.cells.temp': 'GPUs, temperature °C',
    'cells.label': 'Reading shown in the GPU cells',
    'cells.util': 'Utilization',
    'cells.mem': 'Memory',
    'cells.temp': 'Temperature',

    'serving.title': 'Model serving (vLLM)',
    'serving.note': 'Rates over the last {rate}, latency over the last {latency}',
    'serving.none.title': 'No vLLM metrics found',
    'serving.none.body': 'Tokens per second, running and waiting requests and latency of each served model appear here once Prometheus scrapes the /metrics endpoint of your vLLM servers. GPU monitoring works without them.',
    'serving.replicas': 'vLLM servers: {n}',
    'col.servedModel': 'Model',
    'col.outputTps': 'Output tok/s',
    'col.running': 'Running',
    'col.waiting': 'Waiting',
    'col.ttft': 'First token p95',
    'col.e2e': 'Response p95',
    'col.kv': 'KV cache',

    'trends.serving': 'Serving trends',
    'trends.gpu': 'GPU trends',
    'scope.allModels': 'All {n} models',
    'scope.allServers': 'All {n} servers',
    'scope.total': 'Total of {n} models',
    'tab.servers': 'Servers',
    'tab.processes': 'Processes',
    'tab.gpus': 'GPUs',
    'focus.back': 'Back to the overview',
    'focus.server.sub': '{gpus} GPUs, {active} active',
    'focus.gpu.processes': 'processes: {n}',
    'focus.model.sub': 'vLLM servers: {n}',

    'fact.rps': 'Finished per second',
    'fact.promptTps': 'Input tok/s',
    'fact.ttftP50': 'First token p50',
    'fact.queueP95': 'Queue wait p95',

    'chart.util': 'GPU utilization',
    'chart.utilAvg': 'Average GPU utilization',
    'chart.mem': 'GPU memory in use',
    'chart.temp': 'Temperature',
    'chart.tempMax': 'Hottest GPU',
    'chart.power': 'Power draw',
    'chart.outputTps': 'Output tokens per second',
    'chart.waiting': 'Requests waiting',
    'chart.running': 'Requests running',
    'chart.ttft': 'Time to first token (p95)',
    'chart.hotLine': 'limit {temp}°C',
    'chart.queueLine': 'flagged at {n}',
    'chart.asTable': 'Show as table',
    'chart.asChart': 'Show as charts',
    'chart.noData': 'No samples in this range yet.',
    'chart.time': 'Time',
    'chart.aria': '{name}: now {values}; peak {max} over the range',

    'attention.title': 'Needs attention',
    'attention.none': 'Every GPU and model is within limits.',
    'attention.hot': 'hot, {temp}',
    'attention.idle': 'idle, holding {mem}',
    'attention.idle.long': 'Holding {mem}, idle for {min} min',
    'attention.queue': '{n} waiting',
    'attention.queue.long': '{n} requests waiting, first token p95 {ttft}',

    'proc.none': 'No process is using it.',
    'col.host': 'Server',
    'col.gpu': 'GPU',
    'col.model': 'Model',
    'col.state': 'State',
    'col.util': 'Utilization',
    'col.mem': 'Memory',
    'col.temp': 'Temp',
    'col.utilAvg': 'Utilization',
    'col.tempMax': 'Hottest',
    'col.power': 'Power',
    'col.pid': 'PID',
    'col.user': 'User',
    'col.command': 'Command',
    'col.processes': 'Processes',

    'empty.noGpus.title': 'No GPU metrics found',
    'empty.noGpus.body': 'The data source answered, but it holds no {metric} series. Check that dcgm-exporter is running on the GPU servers and that Prometheus scrapes it. If the series carry an extra label, set METRIC_SELECTOR.',
    'empty.noProcesses.title': 'Process data is not being collected',
    'empty.noProcesses.body': 'dcgm-exporter reports each GPU, but not the processes on it. To list PIDs, owners and memory per process, run the minus-gpudeck process exporter on the GPU servers and let Prometheus scrape it.',
    'empty.noProcessesNow': 'No process is using a GPU right now.',
    'error.title': 'Cannot load data',
    'error.stale': 'Showing the last data received at {time}.',
  },

  ko: {
    language: '언어',
    'source.prometheus': 'Prometheus',
    'source.mock': '모의 데이터',
    'source.loading': '연결 중',
    'source.failed': '연결 끊김',

    'motion.label': '효과',
    'motion.off': '효과: 끔',
    'motion.full': '효과: 전체',
    'motion.reduced': '시스템의 "동작 줄이기" 설정 때문에 꺼져 있습니다',
    'flow.title': '요청 흐름',
    'flow.waiting': '대기',
    'flow.limit': '대기 1건마다 한 자리가 채워지고, {limit}건부터 경고로 표시됩니다',
    'flow.running': '처리 중 (점 하나 = 요청 1건)',
    'flow.rate': '출력',

    'range.label': '기간',
    'range.15m': '15분',
    'range.1h': '1시간',
    'range.6h': '6시간',
    'range.24h': '24시간',
    'span.min': '{n}분',
    'span.sec': '{n}초',

    'kpi.util': 'GPU 평균 사용률',
    'kpi.util.sub': 'GPU {gpus}개 중 {active}개 가동',
    'kpi.mem': 'GPU 메모리',
    'kpi.mem.sub': '{pct} 사용 중',
    'kpi.power': '전력',
    'kpi.power.sub': 'GPU당 {watts}',
    'kpi.temp': '최고 온도',
    'kpi.temp.hot': '{limit} 이상 {n}개',
    'kpi.temp.ok': '기준 {limit}',
    'kpi.output': '출력 토큰',
    'kpi.output.sub': '입력 {rate} tok/s',
    'kpi.running': '처리 중 요청',
    'kpi.running.sub': '초당 {rate}건 완료',
    'kpi.waiting': '대기 요청',
    'kpi.waiting.queued': '모델 {models}개 중 {n}개가 {limit}건 이상',
    'kpi.waiting.ok': '{limit}건 이상인 모델 없음',
    'kpi.ttft': '첫 토큰 p95 (가장 느린 모델)',

    'state.free': '여유',
    'state.active': '가동',
    'state.idle': '유휴',
    'state.hot': '과열',

    'servers.title': 'GPU 서버',
    'fleet.focus': '{host} 보기',
    'fleet.cells.util': 'GPU별 사용률 %',
    'fleet.cells.mem': 'GPU별 메모리 사용 %',
    'fleet.cells.temp': 'GPU별 온도 °C',
    'cells.label': 'GPU 칸에 표시할 값',
    'cells.util': '사용률',
    'cells.mem': '메모리',
    'cells.temp': '온도',

    'serving.title': '모델 서빙 (vLLM)',
    'serving.note': '속도는 최근 {rate}, 지연은 최근 {latency} 기준',
    'serving.none.title': 'vLLM 메트릭을 찾지 못했습니다',
    'serving.none.body': 'Prometheus가 vLLM 서버의 /metrics 를 수집하면 모델별 초당 토큰, 처리 중·대기 요청, 지연 시간이 여기에 표시됩니다. GPU 모니터링은 이것 없이도 동작합니다.',
    'serving.replicas': 'vLLM 서버 {n}대',
    'col.servedModel': '모델',
    'col.outputTps': '출력 tok/s',
    'col.running': '처리 중',
    'col.waiting': '대기',
    'col.ttft': '첫 토큰 p95',
    'col.e2e': '전체 응답 p95',
    'col.kv': 'KV 캐시',

    'trends.serving': '서빙 추이',
    'trends.gpu': 'GPU 추이',
    'scope.allModels': '전체 모델 {n}개',
    'scope.allServers': '전체 서버 {n}대',
    'scope.total': '모델 {n}개 합계',
    'tab.servers': '서버',
    'tab.processes': '프로세스',
    'tab.gpus': 'GPU 목록',
    'focus.back': '전체 보기로 돌아가기',
    'focus.server.sub': 'GPU {gpus}개 중 {active}개 가동',
    'focus.gpu.processes': '프로세스 {n}개',
    'focus.model.sub': 'vLLM 서버 {n}대',

    'fact.rps': '초당 완료 요청',
    'fact.promptTps': '입력 tok/s',
    'fact.ttftP50': '첫 토큰 p50',
    'fact.queueP95': '큐 대기 p95',

    'chart.util': 'GPU 사용률',
    'chart.utilAvg': 'GPU 평균 사용률',
    'chart.mem': 'GPU 메모리 사용량',
    'chart.temp': '온도',
    'chart.tempMax': '가장 뜨거운 GPU',
    'chart.power': '전력',
    'chart.outputTps': '초당 출력 토큰',
    'chart.waiting': '대기 요청',
    'chart.running': '처리 중 요청',
    'chart.ttft': '첫 토큰까지 걸린 시간 (p95)',
    'chart.hotLine': '기준 {temp}°C',
    'chart.queueLine': '경고 기준 {n}건',
    'chart.asTable': '표로 보기',
    'chart.asChart': '차트로 보기',
    'chart.noData': '이 기간에는 아직 수집된 값이 없습니다.',
    'chart.time': '시각',
    'chart.aria': '{name}: 현재 {values}, 기간 중 최고 {max}',

    'attention.title': '확인이 필요한 항목',
    'attention.none': '모든 GPU와 모델이 정상 범위입니다.',
    'attention.hot': '과열 {temp}',
    'attention.idle': '유휴, {mem} 점유',
    'attention.idle.long': '{mem} 점유한 채 {min}분간 유휴',
    'attention.queue': '대기 {n}건',
    'attention.queue.long': '요청 {n}건 대기 중, 첫 토큰 p95 {ttft}',

    'proc.none': '사용 중인 프로세스가 없습니다.',
    'col.host': '서버',
    'col.gpu': 'GPU',
    'col.model': '모델',
    'col.state': '상태',
    'col.util': '사용률',
    'col.mem': '메모리',
    'col.temp': '온도',
    'col.utilAvg': '평균 사용률',
    'col.tempMax': '최고 온도',
    'col.power': '전력',
    'col.pid': 'PID',
    'col.user': '사용자',
    'col.command': '명령',
    'col.processes': '프로세스',

    'empty.noGpus.title': 'GPU 메트릭을 찾지 못했습니다',
    'empty.noGpus.body': '데이터 소스는 응답했지만 {metric} 시계열이 없습니다. GPU 서버에서 dcgm-exporter가 실행 중인지, Prometheus가 이를 수집하는지 확인하세요. 시계열에 추가 라벨이 붙어 있다면 METRIC_SELECTOR를 설정하세요.',
    'empty.noProcesses.title': '프로세스 정보를 수집하고 있지 않습니다',
    'empty.noProcesses.body': 'dcgm-exporter는 GPU 상태만 알려 주고, 그 위에서 도는 프로세스는 알려 주지 않습니다. PID, 사용자, 프로세스별 메모리를 보려면 GPU 서버에 minus-gpudeck process exporter를 실행하고 Prometheus가 수집하게 하세요.',
    'empty.noProcessesNow': '지금 GPU를 쓰는 프로세스가 없습니다.',
    'error.title': '데이터를 불러올 수 없습니다',
    'error.stale': '{time}에 받은 마지막 데이터를 표시하고 있습니다.',
  },
};

let lang = 'en';

export function initLang() {
  let stored = null;
  try {
    stored = localStorage.getItem('gpudeck.lang');
  } catch {
    /* storage unavailable */
  }
  if (stored && messages[stored]) lang = stored;
  else lang = (navigator.language || 'en').toLowerCase().startsWith('ko') ? 'ko' : 'en';
  document.documentElement.lang = lang;
  return lang;
}

export function setLang(next) {
  if (!messages[next]) return;
  lang = next;
  document.documentElement.lang = lang;
  try {
    localStorage.setItem('gpudeck.lang', lang);
  } catch {
    /* storage unavailable */
  }
}

export const getLang = () => lang;

export function t(key, vars) {
  let text = messages[lang][key] ?? messages.en[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, value);
  }
  return text;
}

/** Fill every element that declares its string with data-i18n. */
export function applyStatic(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
}
