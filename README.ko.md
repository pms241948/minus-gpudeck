# minus-gpudeck

[English](README.md)

한 화면으로 보는 GPU 서버 모니터링입니다. 모든 GPU 서버를 호스트네임별로
보여 주고 GPU마다 사용률, 메모리, 온도, 전력을 표시합니다. 그 옆에는 그
GPU에서 vLLM이 서빙하는 모델의 초당 출력 토큰, 처리 중·대기 요청, 지연
시간이 함께 나옵니다.

![GPU 서버 6대와 서빙 모델 3개를 표시한 minus-gpudeck](docs/screenshot-ko.png)

이미 수집하고 있을 가능성이 높은 메트릭, 즉
[dcgm-exporter](https://github.com/NVIDIA/dcgm-exporter)와
[vLLM](https://docs.vllm.ai/en/latest/usage/metrics.html)의 값을 Prometheus에서
읽습니다. 일반 GPU 서버든 Kubernetes 클러스터의 GPU 노드든 똑같이 동작하며,
Pod나 네임스페이스가 아니라 서버, GPU, 모델을 보여 줍니다.

이 문서의 그림은 내장 시뮬레이터가 바쁜 시간대를 흉내 낼 때의 화면이며, 명령 한 줄로
[직접 실행해](#gpu-없이-실행해-보기) 볼 수 있습니다.

## 화면 구성

![여섯 영역에 번호를 붙인 화면](docs/overview-ko.png)

| | 영역 | 보여 주는 것 |
| --- | --- | --- |
| 1 | **확인이 필요한 항목** | 85°C 이상인 GPU, 메모리를 점유한 채 30분간 유휴인 GPU, 대기 요청이 10건 이상인 모델. 누르면 그 대상을 따라갑니다 |
| 2 | **핵심 수치** | 서빙 4개와 GPU 4개. 각각 선택한 기간의 추이가 붙습니다 |
| 3 | **모델 서빙 (vLLM)** | 모델별 초당 출력 토큰, 처리 중·대기 요청, 첫 토큰까지 걸린 시간, 전체 응답 시간, KV 캐시 사용률. 표 아래에는 요청 흐름이 있습니다 |
| 4 | **GPU 서버** | 호스트네임마다 한 줄, GPU마다 칸 하나. 칸에는 사용률, 메모리, 온도 중 고른 값이 적히고 그 값에 따라 색이 짙어집니다. 탭을 바꾸면 GPU 전체 목록이나 프로세스 목록이 나옵니다 |
| 5 | **서빙 추이** | 모델마다 선을 따로 그리므로 한 모델에 쌓이는 대기열이 다른 모델에 묻히지 않습니다 |
| 6 | **GPU 추이** | 사용률, 메모리, 가장 뜨거운 GPU, 전력. 전체 서버 또는 선택한 대상 기준입니다 |

왼쪽 절반은 현재 상태이고 오른쪽 절반은 그 추이입니다. 상단의 기간은
15분에서 24시간까지 고를 수 있습니다. 데스크톱 창에서는 스크롤할 필요가
없습니다.

### 요청 흐름

![문 앞에서 기다리는 요청과 모델마다 지나가는 요청](docs/flow-ko.gif)

모델마다 한 줄입니다. 문 왼쪽에는 경고 기준(10건)만큼 자리가 있고 대기
요청 1건마다 한 자리가 채워집니다. 자리가 다 차면 경고 색으로 바뀌고 옆의
숫자가 계속 건수를 알려 줍니다. 문 오른쪽에서는 점 하나가 처리 중인 요청
1건이며, 그 요청이 토큰을 내는 속도만큼 빠르게 지나갑니다. 부하 때문에
느려진 모델은 점도 느리게 흐릅니다.

### 모델 하나 따라가기

![모델 하나를 선택한 화면](docs/screenshot-model-ko.png)

표나 요청 흐름에서 모델을 누르면 서빙 추이가 그 모델로 바뀝니다. 그
모델의 선과 함께 초당 완료 요청, 초당 입력 토큰, 첫 토큰까지 걸린 시간의
중앙값, 큐 대기 시간이 나옵니다.

### 서버나 GPU 따라가기

![GPU 하나를 선택하고 마우스를 올린 화면](docs/screenshot-gpu-ko.png)

서버 이름이나 GPU 칸을 누르면 GPU 추이와 GPU 목록, 프로세스 목록이 그
대상으로 바뀝니다. 칸에 마우스를 올리면 그 GPU의 값이 나옵니다.

### 그 밖에

- **이력.** 15분에서 24시간까지, 전체, 서버 한 대, GPU 하나, 모델 하나
  단위로 봅니다. 모든 차트는 표로도 볼 수 있습니다.
- **끌 수 있는 움직임.** 수치는 새 값까지 세어 올라가고, 기간을 바꾸면
  차트가 왼쪽부터 그려지며, 과열된 GPU와 요청이 밀린 모델에는 느린 맥박이
  표시됩니다. 상단의 "효과" 메뉴에서 요청 흐름까지 한 번에 끌 수 있고,
  시스템의 "동작 줄이기" 설정이 켜져 있어도 꺼집니다.
- **프로세스(선택).** 프로세스별 PID, 사용자, 명령, 메모리. 함께 들어 있는
  작은 exporter가 수집합니다.
- **오프라인 실행.** npm 의존성 없음, CDN 없음, 폰트 내장. 페이지는 자기
  출처 밖으로 아무 요청도 보내지 않습니다.
- 한국어와 영어.

## GPU 없이 실행해 보기

Node.js 20 이상이 필요합니다. 설치할 것은 없습니다.

```sh
DATA_SOURCE=mock node server/index.js
# http://localhost:8080 을 엽니다
```

GPU 36개가 달린 가상 서버 6대와 서빙 모델 3개가 표시됩니다.

## 필요한 프로그램

minus-gpudeck은 Prometheus에 이미 쌓인 값을 그려 줄 뿐, 메트릭을 직접
수집하지 않습니다. 따라서 아래 프로그램이 돌고 있어야 합니다. 어느 것도 이
저장소에 포함되어 있지 않지만, `deploy/compose/`의 Compose 파일이 앞의 두
가지를 함께 띄워 줍니다.

| 프로그램 | 실행 위치 | 필요 여부 | 용도 |
| --- | --- | --- | --- |
| [Prometheus](https://prometheus.io/), 또는 같은 HTTP API를 제공하는 것(Thanos Query, VictoriaMetrics) | GPU 서버에 접근할 수 있는 장비 한 대 | **필수** | 메트릭을 수집·저장합니다. minus-gpudeck의 모든 조회가 여기로 갑니다(`PROMETHEUS_URL`) |
| [dcgm-exporter](https://github.com/NVIDIA/dcgm-exporter) | 모든 GPU 서버 | **필수** | GPU별 사용률, 메모리, 온도, 전력. NVIDIA 드라이버가 필요하고, 컨테이너로 띄우면 NVIDIA Container Toolkit도 필요합니다 |
| [vLLM](https://docs.vllm.ai/) (`/metrics`를 Prometheus가 수집) | 모델을 서빙하는 곳 | 선택 | 화면의 모델 서빙 영역: 초당 토큰, 대기열, 지연 시간 |
| process exporter (포함, `exporter/`) | 모든 GPU 서버 | 선택 | GPU 프로세스별 PID, 사용자, 명령, 메모리. `nvidia-smi`가 필요합니다 |
| Node.js 20 이상, 또는 Docker | minus-gpudeck을 띄우는 곳 | **필수** | 웹 서버 실행. npm 패키지는 설치하지 않습니다 |
| 2023년 이후 브라우저 | 사용자 PC | **필수** | Chrome·Edge 111, Firefox 113, Safari 16.2 이상 |

Grafana, Alertmanager, node_exporter, 데이터베이스는 **필요 없습니다**.
minus-gpudeck이 대시보드 역할을 하며 자체 데이터를 보관하지 않습니다. 이력은
Prometheus의 보존 기간만큼 거슬러 올라갑니다.

## 동작 방식

![데이터 경로: 각 GPU 서버의 exporter를 Prometheus가 수집하고, minus-gpudeck이 Prometheus에 질의하며, 브라우저는 minus-gpudeck을 엽니다](docs/architecture-ko.svg)

minus-gpudeck은 Prometheus와만 통신합니다. GPU 서버에 접속하지 않고, 데이터를 따로
저장하지도 않습니다.

| 화면에 보이는 것 | 출처 |
| --- | --- |
| 호스트네임, GPU 번호, 모델 | dcgm-exporter 라벨 `Hostname`, `gpu`, `modelName` |
| 사용률, 메모리, 온도, 전력 | `DCGM_FI_DEV_GPU_UTIL`, `FB_USED`, `FB_FREE`, `GPU_TEMP`, `POWER_USAGE` |
| 초당 출력 토큰, 초당 입력 토큰 | `rate(vllm:generation_tokens_total)`, `rate(vllm:prompt_tokens_total)` |
| 처리 중 요청, 대기 요청 | `vllm:num_requests_running`, `vllm:num_requests_waiting` |
| 첫 토큰까지 걸린 시간, 전체 응답 시간, 큐 대기 시간 | `vllm:time_to_first_token_seconds`, `vllm:e2e_request_latency_seconds`, `vllm:request_queue_time_seconds`의 p50/p95 |
| KV 캐시 사용률 | `vllm:kv_cache_usage_perc` |
| 프로세스별 PID, 사용자, 명령, 메모리 | `exporter/`의 process exporter (선택) |

필수는 dcgm-exporter 메트릭뿐입니다. vLLM 메트릭이 없으면 모델 패널에 안내가
나오고 나머지는 그대로 동작합니다. process exporter도 마찬가지입니다.

vLLM은 API와 같은 포트의 `/metrics`에서 메트릭을 제공하고, 모델 이름은
`model_name` 라벨에 들어 있습니다. 이 라벨로 묶기 때문에 같은 모델을 서빙하는
서버가 여러 대여도 한 줄로 표시됩니다.

minus-gpudeck에 vLLM 서버 주소를 입력하는 곳은 없습니다. vLLM 서버를
Prometheus 수집 설정에 추가하면(`deploy/compose/prometheus.yml` 참고) 그
서버의 모델이 화면에 나타납니다. 모델들이 router나 게이트웨이 뒤에 있어 API
주소가 하나뿐이라면, router가 아니라 그 뒤의 vLLM 서버들을 수집하세요.
여기에 표시되는 수치는 vLLM 엔진 자체의 메트릭에서 나오며, router가 내보내는
메트릭은 읽지 않습니다.

## 설치

이미지를 한 번 빌드합니다. 빌드 중에는 Node.js 베이스 이미지 외에 아무것도
내려받지 않습니다.

```sh
make image                    # minus-gpudeck:0.2.0 빌드
make image-tar                # 같은 이미지를 파일로 저장 (다른 곳으로 옮길 때)
```

### 일반 GPU 서버 (Docker Compose)

**GPU 서버마다** 실행합니다(NVIDIA Container Toolkit 필요).

```sh
cd deploy/compose
DCGM_EXPORTER_IMAGE=<dcgm-exporter 이미지> docker compose -f gpu-server.compose.yaml up -d
```

**GPU 서버에 접근할 수 있는 장비 한 대**에서 `deploy/compose/prometheus.yml`에
GPU 서버와 vLLM 서버 목록을 적은 뒤 실행합니다.

```sh
cd deploy/compose
docker compose -f monitor.compose.yaml up -d
# http://<그 장비>:8080 을 엽니다
```

Prometheus나 dcgm-exporter를 이미 운영 중이면 파일에서 그 서비스를 지우고
나머지만 쓰면 됩니다.

process exporter를 컨테이너 없이 돌리려면
`deploy/systemd/minus-gpudeck-process-exporter.service`를 참고하세요.

### Kubernetes

```sh
# 먼저 deploy/kubernetes/minus-gpudeck.yaml 의 PROMETHEUS_URL 을 맞춥니다
kubectl apply -k deploy/kubernetes/
kubectl -n monitoring port-forward svc/minus-gpudeck 8080:80
```

`process-exporter.yaml`은 GPU 노드용 DaemonSet입니다. 프로세스 정보가 필요
없으면 `kustomization.yaml`에서 빼세요. Prometheus Operator를 쓴다면
`deploy/kubernetes/optional/podmonitor.yaml`도 적용합니다.

### 컨테이너 없이

```sh
PROMETHEUS_URL=http://prometheus.example:9090 node server/index.js
```

## 오프라인 설치

minus-gpudeck은 실행 중에 인터넷에 접속하지 않습니다. npm 의존성이 없고, 폰트는
`web/fonts/`에 들어 있으며, 페이지의 콘텐츠 보안 정책은 자기 출처만
허용합니다.

1. 인터넷이 되는 장비에서 `make image-tar`.
2. `minus-gpudeck-0.2.0.tar.gz`를 옮긴 뒤 `docker load -i minus-gpudeck-0.2.0.tar.gz`
   (또는 내부 레지스트리에 푸시).
3. 빌드 시점에 Docker Hub에 접근할 수 없으면 미러에서 빌드합니다.
   `make image NODE_IMAGE=registry.example.com/library/node:24-bookworm-slim`

dcgm-exporter와 Prometheus 이미지는 minus-gpudeck에 포함되지 않습니다. 서버에 없다면
같은 방법으로 옮기세요.

## 설정

웹 서버의 환경 변수:

| 변수 | 기본값 | 의미 |
| --- | --- | --- |
| `PROMETHEUS_URL` | 필수 | Prometheus HTTP API를 제공하는 주소 |
| `DATA_SOURCE` | `prometheus` | `mock`이면 가상 서버를 표시 |
| `SITE_NAME` | 없음 | 로고 옆에 표시되는 이름 |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | 수신 주소 |
| `REFRESH_SECONDS` | `5` | 화면이 새 값을 요청하는 주기 (최소 2) |
| `METRIC_SELECTOR` | 없음 | 모든 쿼리에 붙는 라벨 조건. 예: `site="lab"` |
| `HOST_LABEL` | 자동 감지 | 호스트네임이 들어 있는 라벨. `Hostname`, `node`, `kubernetes_node`, `instance` 순으로 찾습니다 |
| `GPU_ID_LABEL`, `GPU_INDEX_LABEL`, `GPU_MODEL_LABEL` | `UUID`, `gpu`, `modelName` | dcgm-exporter 시계열의 라벨 |
| `VLLM_METRIC_SELECTOR` | `METRIC_SELECTOR`와 동일 | vLLM 시계열의 라벨 조건. GPU 쪽과 다를 때만 설정 |
| `VLLM_MODEL_LABEL` | `model_name` | 서빙 모델 이름이 들어 있는 라벨 |
| `VLLM_RATE_WINDOW_SECONDS` | `60` | 토큰·요청 속도를 계산하는 구간. 수집 주기의 2배 이상으로 유지 |
| `QUEUE_WARN_REQUESTS` | `10` | 대기 요청이 이 값 이상인 모델을 경고로 표시 |
| `HOT_TEMP_CELSIUS` | `85` | 이 온도 이상이면 과열 |
| `IDLE_UTIL_PERCENT` | `5` | 이 값 미만이면 일을 하지 않는 것으로 봄 |
| `IDLE_WINDOW_MINUTES` | `30` | 그 상태가 이만큼 이어지면 유휴 |
| `HELD_MEMORY_PERCENT` | `5` | 메모리 사용이 이 값 이상이면 점유 중으로 봄 |
| `PROMETHEUS_BEARER_TOKEN`, `PROMETHEUS_BEARER_TOKEN_FILE` | 없음 | Prometheus용 Bearer 토큰 |
| `PROMETHEUS_BASIC_AUTH`, `PROMETHEUS_BASIC_AUTH_FILE` | 없음 | Prometheus용 `user:password` |
| `PROMETHEUS_TIMEOUT_MS` | `10000` | 쿼리 제한 시간 |

process exporter의 환경 변수:

| 변수 | 기본값 | 의미 |
| --- | --- | --- |
| `PORT` | `9101` | `/metrics`를 제공하는 포트 |
| `HOST_NAME` | 서버의 호스트네임 | `host` 라벨의 값 |
| `INTERVAL_SECONDS` | `15` | `nvidia-smi` 실행 주기 (최소 5) |
| `PASSWD_FILE` | `/etc/passwd` | 사용자 이름을 찾는 파일. 항목이 없는 UID는 숫자로 표시 |
| `COLLECT_UTIL` | `true` | `false`면 프로세스별 사용률 측정을 생략 |

### GPU 상태

| 상태 | 의미 |
| --- | --- |
| 가동 | 사용률이 5% 이상이거나, 메모리를 점유한 채 최근 30분 안에 5% 이상이었음 |
| 유휴 | 메모리를 점유하고 있지만 사용률이 30분 동안 5% 미만 |
| 여유 | 하는 일도, 점유한 메모리도 없음 |
| 과열 | 온도가 85°C 이상. 위 상태와 함께 표시 |

## 보안

- minus-gpudeck에는 로그인이 없습니다. GPU 사용 현황과 사용자 이름을 네트워크의
  모든 사람에게 보이면 안 된다면 리버스 프록시나 네트워크 정책 같은 접근
  제어 뒤에 두세요.
- 서버는 Prometheus 인증 정보를 Prometheus에만 보내고, 브라우저로는 보내지
  않습니다.
- process exporter는 프로세스의 프로그램과 스크립트 이름만 내보내고 나머지
  인자는 버립니다. 명령줄에 토큰이 들어 있는 경우가 많기 때문입니다.
- process exporter는 GPU 프로세스를 보기 위해 호스트의 PID 네임스페이스가
  필요합니다. 리눅스 capability는 모두 내려놓고 읽기 전용 파일 시스템을
  씁니다.

## 개발

```sh
make dev      # 가상 데이터, 변경 시 자동 재시작
make test     # node --test
node tools/fake-dcgm-exporter.js   # 가상 서버를 dcgm-exporter와 vLLM처럼 :9400 에서 제공
```

```
server/     웹 서버와 Prometheus 쿼리 (의존성 없음)
web/        화면: HTML, CSS, ES 모듈 그대로, 빌드 단계 없음
exporter/   process exporter
deploy/     Compose 파일, Kubernetes 매니페스트, systemd 유닛
tools/      GPU 없이 전체 경로를 시험하는 가짜 dcgm-exporter·vLLM
```

### 검증된 범위

내장 시뮬레이터와, 가짜 exporter를 수집하는 실제 Prometheus로 검증했습니다.
후자로 vLLM 메트릭의 속도·지연 분위수 쿼리까지 확인했습니다. 실제
dcgm-exporter, 실제 vLLM 서버, GPU 하드웨어에서는 아직 검증하지 않았습니다.
vLLM 메트릭 이름은 공식 문서를 따랐고, 카운터는 `_total` 접미사가 있든 없든,
KV 캐시 게이지는 예전 이름 `vllm:gpu_cache_usage_perc`로도 읽습니다. 사용하는
서버에서 이름이나 라벨이 다르면 이슈로 알려 주세요.

## 라이선스

Apache-2.0. 내장 폰트는 IBM Plex이며 SIL Open Font License입니다.
`web/fonts/`를 참고하세요.
