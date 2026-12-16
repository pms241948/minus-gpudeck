// UI strings. To add a language, add a block here and an <option> in index.html.

const messages = {
  en: {
    language: 'Language',
    'source.prometheus': 'Prometheus link',
    'source.mock': 'Simulated feed',
    'source.loading': 'Connecting',
    'source.failed': 'Link lost',

    'range.label': 'Range',
    'range.15m': '15 min',
    'range.1h': '1 hour',
    'range.6h': '6 hours',
    'range.24h': '24 hours',

    'focus.all': 'All servers',
    'focus.all.sub': '{servers} servers, {gpus} GPUs',
    'focus.server.sub': '{gpus} GPUs, {model}',
    'focus.gpu': 'GPU {index}',
    'focus.back': 'Show all servers',
    'reactor.util': 'utilization',
    'reactor.utilAvg': 'average utilization',
    'reactor.aria': '{name}: {util} utilization, memory {mem}',

    'readout.active': 'Active GPUs',
    'readout.vram': 'Memory',
    'readout.tempMax': 'Hottest',
    'readout.temp': 'Temperature',
    'readout.power': 'Power',
    'readout.state': 'State',

    'state.free': 'Standby',
    'state.active': 'Active',
    'state.idle': 'Idle',
    'state.hot': 'Hot',

    'legend.util': 'Outer ring: utilization',
    'legend.mem': 'Inner ring: memory',
    'legend.temp': 'Bar: temperature',
    'legend.orbit': 'The marker circles faster as load rises',
    'bays.title': 'Servers',
    'bay.focus': 'Focus on {host}',
    'bay.util': 'Load',
    'bay.power': 'Power',
    'bay.tempMax': 'Hottest',
    'bay.active': 'Active',

    'advisory.title': 'Needs attention',
    'advisory.none': 'Nothing to report. Every GPU is within limits.',
    'advisory.hot': 'Running hot at {temp}',
    'advisory.idle': 'Holding {mem}, idle for {min} min',

    'chart.util': 'Utilization',
    'chart.utilAvg': 'Average utilization',
    'chart.mem': 'Memory in use',
    'chart.temp': 'Temperature',
    'chart.tempMax': 'Hottest GPU',
    'chart.power': 'Power draw',
    'chart.hotLine': '{temp}°C limit',
    'chart.asTable': 'Show as table',
    'chart.asChart': 'Show as traces',
    'chart.noData': 'No samples in this range yet.',
    'chart.time': 'Time',
    'chart.aria': '{name}: now {value}, between {min} and {max} over the range',

    'proc.onGpu': 'Processes on this GPU',
    'proc.onServer': 'Processes on this server',
    'proc.none': 'No process is using it.',
    'tab.processes': 'Processes',
    'tab.gpus': 'GPUs',
    'col.host': 'Server',
    'col.gpu': 'GPU',
    'col.model': 'Model',
    'col.state': 'State',
    'col.util': 'Utilization',
    'col.mem': 'Memory',
    'col.temp': 'Temp',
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
    'error.title': 'Cannot load GPU data',
    'error.stale': 'Showing the last data received at {time}.',
  },

  ko: {
    language: '언어',
    'source.prometheus': 'Prometheus 연결',
    'source.mock': '모의 데이터',
    'source.loading': '연결 중',
    'source.failed': '연결 끊김',

    'range.label': '기간',
    'range.15m': '15분',
    'range.1h': '1시간',
    'range.6h': '6시간',
    'range.24h': '24시간',

    'focus.all': '전체 서버',
    'focus.all.sub': '서버 {servers}대, GPU {gpus}개',
    'focus.server.sub': 'GPU {gpus}개, {model}',
    'focus.gpu': 'GPU {index}',
    'focus.back': '전체 서버 보기',
    'reactor.util': '사용률',
    'reactor.utilAvg': '평균 사용률',
    'reactor.aria': '{name}: 사용률 {util}, 메모리 {mem}',

    'readout.active': '가동 GPU',
    'readout.vram': '메모리',
    'readout.tempMax': '최고 온도',
    'readout.temp': '온도',
    'readout.power': '전력',
    'readout.state': '상태',

    'state.free': '대기',
    'state.active': '가동',
    'state.idle': '유휴',
    'state.hot': '과열',

    'legend.util': '바깥 링: 사용률',
    'legend.mem': '안쪽 링: 메모리',
    'legend.temp': '막대: 온도',
    'legend.orbit': '부하가 높을수록 표식이 빨리 돕니다',
    'bays.title': '서버',
    'bay.focus': '{host} 자세히 보기',
    'bay.util': '부하',
    'bay.power': '전력',
    'bay.tempMax': '최고',
    'bay.active': '가동',

    'advisory.title': '확인이 필요한 GPU',
    'advisory.none': '보고할 내용이 없습니다. 모든 GPU가 정상 범위입니다.',
    'advisory.hot': '{temp}, 과열 상태',
    'advisory.idle': '{mem} 점유한 채 {min}분간 유휴',

    'chart.util': '사용률',
    'chart.utilAvg': '평균 사용률',
    'chart.mem': '메모리 사용량',
    'chart.temp': '온도',
    'chart.tempMax': '가장 뜨거운 GPU',
    'chart.power': '전력',
    'chart.hotLine': '과열 기준 {temp}°C',
    'chart.asTable': '표로 보기',
    'chart.asChart': '파형으로 보기',
    'chart.noData': '이 기간에는 아직 수집된 값이 없습니다.',
    'chart.time': '시각',
    'chart.aria': '{name}: 현재 {value}, 기간 중 {min}~{max}',

    'proc.onGpu': '이 GPU의 프로세스',
    'proc.onServer': '이 서버의 프로세스',
    'proc.none': '사용 중인 프로세스가 없습니다.',
    'tab.processes': '프로세스',
    'tab.gpus': 'GPU 목록',
    'col.host': '서버',
    'col.gpu': 'GPU',
    'col.model': '모델',
    'col.state': '상태',
    'col.util': '사용률',
    'col.mem': '메모리',
    'col.temp': '온도',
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
    'error.title': 'GPU 데이터를 불러올 수 없습니다',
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
