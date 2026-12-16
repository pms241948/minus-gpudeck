# minus-gpudeck

[English](README.md)

GPU 서버를 위한 관제 화면입니다. 한 화면에서 모든 GPU 서버를 호스트네임별로
보여 주고, GPU마다 사용률, 메모리, 온도, 전력과 그 GPU를 쓰는 프로세스를
표시합니다.

![GPU 서버 6대를 표시한 minus-gpudeck](docs/screenshot-ko.png)

이미 수집하고 있을 가능성이 높은 메트릭, 즉
[dcgm-exporter](https://github.com/NVIDIA/dcgm-exporter)의 값을 Prometheus에서
읽습니다. 일반 GPU 서버든 Kubernetes 클러스터의 GPU 노드든 똑같이 동작하며,
Pod나 네임스페이스가 아니라 서버와 GPU를 보여 줍니다.

- **모든 GPU를 한 화면에.** GPU 하나가 다이얼 하나이고, 서버 호스트네임별로
  묶입니다. 바깥 링은 사용률, 안쪽 링은 메모리, 아래 막대는 온도입니다.
  다이얼을 도는 표식은 GPU 부하가 높을수록 빨리 돕니다.
- **무엇이든 자세히.** 서버나 GPU를 누르면 왼쪽의 큰 게이지, 그 아래 파형
  네 개, 프로세스 목록이 그 대상으로 바뀝니다.
- **확인이 필요한 GPU.** 85°C 이상인 GPU는 깜빡이며 과열로 표시됩니다.
  메모리를 점유한 채 사용률이 30분 동안 5% 미만인 GPU는 유휴로 표시됩니다.
- **이력.** 사용률, 메모리, 온도, 전력을 15분에서 24시간까지, 전체 서버,
  서버 한 대, GPU 하나 단위로 봅니다.
- **프로세스(선택).** 프로세스별 PID, 사용자, 명령, 메모리. 함께 들어 있는
  작은 exporter가 수집합니다.
- **오프라인 실행.** npm 의존성 없음, CDN 없음, 폰트 내장. 페이지는 자기
  출처 밖으로 아무 요청도 보내지 않습니다.
- 한국어와 영어. 시스템에서 동작 줄이기를 켜면 애니메이션이 멈춥니다.

![GPU 하나를 선택한 화면](docs/screenshot-gpu-ko.png)

## GPU 없이 실행해 보기

Node.js 20 이상이 필요합니다. 설치할 것은 없습니다.

```sh
DATA_SOURCE=mock node server/index.js
# http://localhost:8080 을 엽니다
```

GPU 36개가 달린 가상 서버 6대가 표시됩니다.

## 동작 방식

```
GPU 서버                                 모니터링 장비
┌──────────────────────────────┐         ┌──────────────────────────────┐
│ dcgm-exporter       :9400 ───┼────────▶│ Prometheus ◀── minus-gpudeck :8080 │◀── 브라우저
│ process exporter    :9101 ───┼────────▶│                              │
│   (선택, 이 저장소에 포함)   │         └──────────────────────────────┘
└──────────────────────────────┘
```

minus-gpudeck은 Prometheus와만 통신합니다. GPU 서버에 접속하지 않고, 데이터를 따로
저장하지도 않습니다.

| 화면에 보이는 것 | 출처 |
| --- | --- |
| 호스트네임, GPU 번호, 모델 | dcgm-exporter 라벨 `Hostname`, `gpu`, `modelName` |
| 사용률, 메모리, 온도, 전력 | `DCGM_FI_DEV_GPU_UTIL`, `FB_USED`, `FB_FREE`, `GPU_TEMP`, `POWER_USAGE` |
| 프로세스별 PID, 사용자, 명령, 메모리 | `exporter/`의 process exporter (선택) |

dcgm-exporter는 GPU 상태만 알려 주고 그 위의 프로세스는 알려 주지 않습니다.
process exporter가 없어도 나머지는 그대로 동작하고, 프로세스 탭에 무엇이
빠졌는지 안내가 나옵니다.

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
서버 목록을 적은 뒤 실행합니다.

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
| 대기 | 하는 일도, 점유한 메모리도 없음 |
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
node tools/fake-dcgm-exporter.js   # 가상 서버를 dcgm-exporter처럼 :9400 에서 제공
```

```
server/     웹 서버와 Prometheus 쿼리 (의존성 없음)
web/        화면: HTML, CSS, ES 모듈 그대로, 빌드 단계 없음
exporter/   process exporter
deploy/     Compose 파일, Kubernetes 매니페스트, systemd 유닛
tools/      GPU 없이 전체 경로를 시험하는 가짜 dcgm-exporter
```

### 검증된 범위

내장 시뮬레이터와, 가짜 exporter를 수집하는 실제 Prometheus로 검증했습니다.
실제 dcgm-exporter와 GPU 하드웨어에서는 아직 검증하지 않았습니다. 사용하는
서버에서 라벨이나 열이 다르면 이슈로 알려 주세요.

## 라이선스

Apache-2.0. 내장 폰트는 IBM Plex와 Chakra Petch이며 모두 SIL Open Font
License입니다. `web/fonts/`를 참고하세요.
