# minus-gpudeck

[한국어](README.ko.md)

GPU server monitoring on one screen. It shows every GPU server by hostname
with the load, memory, temperature and power of each GPU, and next to it the
models that vLLM is serving on them: output tokens per second, requests
running and waiting, and latency.

![minus-gpudeck showing six GPU servers and three served models](docs/screenshot-en.png)

It reads the metrics you most likely already collect:
[dcgm-exporter](https://github.com/NVIDIA/dcgm-exporter) and
[vLLM](https://docs.vllm.ai/en/latest/usage/metrics.html), both through
Prometheus. It works the same for plain GPU servers and for GPU nodes of a
Kubernetes cluster; it shows servers, GPUs and models, not pods or namespaces.

The pictures on this page show the built-in simulator at a busy hour; you can
[run yourself](#try-it-without-gpus) in one command.

## The screen

![The screen with its six areas numbered](docs/overview-en.png)

| | Area | What it shows |
| --- | --- | --- |
| 1 | **Needs attention** | GPUs at or above 85°C, GPUs that hold memory while idle for 30 minutes, and models with 10 or more requests waiting. Click one to follow it |
| 2 | **Headline figures** | Four for serving and four for the GPUs, each with its trend over the chosen range |
| 3 | **Model serving (vLLM)** | Per model: output tokens per second, requests running and waiting, time to first token, full response time, KV cache use. Under the table, the request flow |
| 4 | **GPU servers** | One row per hostname, one cell per GPU. A cell prints utilization, memory or temperature, whichever you choose, and is shaded by it. The tabs list every GPU or every process instead |
| 5 | **Serving trends** | One line per model, so a queue building up on one model is not averaged away by the others |
| 6 | **GPU trends** | Utilization, memory, hottest GPU and power, for all servers or for the one you follow |

The left half is the current state and the right half is how it got there.
The range at the top goes from 15 minutes to 24 hours. On a desktop window
nothing needs scrolling.

### Request flow

![Requests waiting at the gate and moving through each model](docs/flow-en.gif)

Each model has a lane. Left of the gate there is one place per waiting
request, as many places as the warning level (10); when they are all taken
they turn to the warning color and the number beside them keeps counting.
Right of the gate every dot is one request being processed, and it moves as
fast as that request produces tokens, so a model slowed down by its load
visibly slows down.

### Follow a model

![One model in focus](docs/screenshot-model-en.png)

Click a model, in the table or in the flow, and the serving trends follow
it: its own lines, plus requests finished per second, input tokens per
second, median time to first token and the wait in the queue.

### Follow a server or a GPU

![One GPU in focus, with its readings beside the pointer](docs/screenshot-gpu-en.png)

Click a server name or a GPU cell and the GPU trends, the GPU list and the
process list follow it. Pointing at a cell shows that GPU's readings.

### Also

- **History.** 15 minutes to 24 hours, for everything, one server, one GPU or
  one model. Every chart can also be read as a table.
- **Motion you can switch off.** Figures count to their new value, charts draw
  in when you change the range, and a hot GPU or a queued model keeps a slow
  pulse. The "Effects" menu in the top bar turns all of it off, the request
  flow included, and so does the system's "reduce motion" setting.
- **Processes (optional).** PID, owner, command and memory per process, from a
  small exporter included here.
- **Runs offline.** No npm dependencies, no CDN, bundled fonts. The page
  requests nothing outside its own origin.
- English and Korean.

## Try it without GPUs

You need Node.js 20 or later. Nothing to install.

```sh
DATA_SOURCE=mock node server/index.js
# open http://localhost:8080
```

This shows six simulated servers with 36 GPUs and three served models.

## Requirements

minus-gpudeck draws what Prometheus already holds. It does not collect
metrics itself, so these have to be running. None of them is bundled here,
but the Compose files under `deploy/compose/` start the first two for you.

| Program | Where it runs | Needed? | What for |
| --- | --- | --- | --- |
| [Prometheus](https://prometheus.io/), or anything that speaks its HTTP API (Thanos Query, VictoriaMetrics) | one machine that can reach the GPU servers | **required** | Scrapes and stores the metrics; minus-gpudeck sends all its queries here (`PROMETHEUS_URL`) |
| [dcgm-exporter](https://github.com/NVIDIA/dcgm-exporter) | every GPU server | **required** | Utilization, memory, temperature and power of each GPU. Needs the NVIDIA driver, and the NVIDIA Container Toolkit when run as a container |
| [vLLM](https://docs.vllm.ai/) with its `/metrics` endpoint scraped by Prometheus | wherever you serve models | optional | The model serving half of the page: tokens per second, queue, latency |
| process exporter (included, `exporter/`) | every GPU server | optional | PID, owner, command and memory per GPU process. Needs `nvidia-smi` |
| Node.js 20 or later, or Docker | where minus-gpudeck runs | **required** | Runs the web server. No npm packages are installed |
| A browser from 2023 or later | your desk | **required** | Chrome or Edge 111, Firefox 113, Safari 16.2, or newer |

You do **not** need Grafana, Alertmanager, node_exporter or a database.
minus-gpudeck is the dashboard, and it keeps no data of its own: history
goes back as far as your Prometheus retention does.

## How it works

![Data path: exporters on each GPU server are scraped by Prometheus, minus-gpudeck queries Prometheus, and the browser opens minus-gpudeck](docs/architecture-en.svg)

minus-gpudeck only talks to Prometheus. It does not log in to the GPU servers and
keeps no data of its own.

| What you see | Where it comes from |
| --- | --- |
| Hostname, GPU index, model | dcgm-exporter labels `Hostname`, `gpu`, `modelName` |
| Utilization, memory, temperature, power | `DCGM_FI_DEV_GPU_UTIL`, `FB_USED`, `FB_FREE`, `GPU_TEMP`, `POWER_USAGE` |
| Output tokens per second, input tokens per second | `rate(vllm:generation_tokens_total)`, `rate(vllm:prompt_tokens_total)` |
| Requests running and waiting | `vllm:num_requests_running`, `vllm:num_requests_waiting` |
| Time to first token, full response time, queue wait | p50/p95 of `vllm:time_to_first_token_seconds`, `vllm:e2e_request_latency_seconds`, `vllm:request_queue_time_seconds` |
| KV cache use | `vllm:kv_cache_usage_perc` |
| PID, owner, command, memory per process | the process exporter in `exporter/` (optional) |

Only the dcgm-exporter metrics are required. Without vLLM metrics the model
panel says so and the rest works; the same goes for the process exporter.

vLLM serves its metrics on the same port as its API, at `/metrics`, with the
model in the `model_name` label. Models are grouped by that label, so several
servers of one model appear as one row.

You never give minus-gpudeck the address of a vLLM server. Add each vLLM
server to the Prometheus scrape configuration (see
`deploy/compose/prometheus.yml`) and its models appear on the page. If the
models sit behind a router or gateway with a single API address, scrape the
vLLM servers behind it, not the router: the figures shown here come from the
metrics of the vLLM engine itself, and a router's own metrics are not read.

## Install

Build the image once. The build downloads nothing but the Node.js base image.

```sh
make image                    # builds minus-gpudeck:0.2.0
make image-tar                # the same, saved to a file to carry elsewhere
```

### Plain GPU servers, with Docker Compose

On **each GPU server** (needs the NVIDIA Container Toolkit):

```sh
cd deploy/compose
DCGM_EXPORTER_IMAGE=<a dcgm-exporter image> docker compose -f gpu-server.compose.yaml up -d
```

On **one machine that can reach them**, list the GPU servers and the vLLM
servers in `deploy/compose/prometheus.yml`, then:

```sh
cd deploy/compose
docker compose -f monitor.compose.yaml up -d
# open http://<that machine>:8080
```

If you already run Prometheus or dcgm-exporter, delete that service from the
file and keep the rest.

To run the process exporter without a container, see
`deploy/systemd/minus-gpudeck-process-exporter.service`.

### Kubernetes

```sh
# set PROMETHEUS_URL in deploy/kubernetes/minus-gpudeck.yaml first
kubectl apply -k deploy/kubernetes/
kubectl -n monitoring port-forward svc/minus-gpudeck 8080:80
```

`process-exporter.yaml` is a DaemonSet for the GPU nodes; remove it from
`kustomization.yaml` if you do not want per-process data. With the Prometheus
Operator, also apply `deploy/kubernetes/optional/podmonitor.yaml`.

### Without containers

```sh
PROMETHEUS_URL=http://prometheus.example:9090 node server/index.js
```

## Offline installation

Nothing in minus-gpudeck reaches the internet at run time: there are no npm
dependencies, the fonts are in `web/fonts/`, and the page's content security
policy allows only its own origin.

1. On a connected machine: `make image-tar`.
2. Carry `minus-gpudeck-0.2.0.tar.gz` across and run `docker load -i minus-gpudeck-0.2.0.tar.gz`
   (or push it to your internal registry).
3. If Docker Hub is unreachable at build time, build from a mirror:
   `make image NODE_IMAGE=registry.example.com/library/node:24-bookworm-slim`.

The dcgm-exporter and Prometheus images are not part of minus-gpudeck; carry them
the same way if the servers do not have them.

## Configuration

Environment variables of the web server:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PROMETHEUS_URL` | required | Address of anything that speaks the Prometheus HTTP API |
| `DATA_SOURCE` | `prometheus` | `mock` shows simulated servers |
| `SITE_NAME` | empty | Shown next to the logo |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Where to listen |
| `REFRESH_SECONDS` | `5` | How often the page asks for new readings (minimum 2) |
| `METRIC_SELECTOR` | empty | Extra label matchers for every query, for example `site="lab"` |
| `HOST_LABEL` | detected | Label that holds the hostname. Detected in this order: `Hostname`, `node`, `kubernetes_node`, `instance` |
| `GPU_ID_LABEL`, `GPU_INDEX_LABEL`, `GPU_MODEL_LABEL` | `UUID`, `gpu`, `modelName` | Labels of the dcgm-exporter series |
| `VLLM_METRIC_SELECTOR` | same as `METRIC_SELECTOR` | Label matchers for the vLLM series, when they differ from the GPU ones |
| `VLLM_MODEL_LABEL` | `model_name` | Label that holds the served model's name |
| `VLLM_RATE_WINDOW_SECONDS` | `60` | Window of the token and request rates; keep it at least twice the scrape interval |
| `QUEUE_WARN_REQUESTS` | `10` | A model with this many requests waiting is flagged |
| `HOT_TEMP_CELSIUS` | `85` | At or above this a GPU is hot |
| `IDLE_UTIL_PERCENT` | `5` | Below this a GPU counts as doing no work |
| `IDLE_WINDOW_MINUTES` | `30` | How long it must stay there to be idle |
| `HELD_MEMORY_PERCENT` | `5` | Memory in use, at or above which a GPU counts as held |
| `PROMETHEUS_BEARER_TOKEN`, `PROMETHEUS_BEARER_TOKEN_FILE` | empty | Bearer token for Prometheus |
| `PROMETHEUS_BASIC_AUTH`, `PROMETHEUS_BASIC_AUTH_FILE` | empty | `user:password` for Prometheus |
| `PROMETHEUS_TIMEOUT_MS` | `10000` | Query timeout |

Environment variables of the process exporter:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `9101` | Where to serve `/metrics` |
| `HOST_NAME` | the server's hostname | Value of the `host` label |
| `INTERVAL_SECONDS` | `15` | How often to run `nvidia-smi` (minimum 5) |
| `PASSWD_FILE` | `/etc/passwd` | Where to look up user names; a UID without an entry is shown as a number |
| `COLLECT_UTIL` | `true` | `false` skips the per-process utilization sample |

### GPU states

| State | Meaning |
| --- | --- |
| Active | Utilization is at or above 5%, or was within the last 30 minutes while memory is held |
| Idle | Memory is held, and utilization has stayed under 5% for 30 minutes |
| Free | No work and no memory held |
| Hot | Temperature is at or above 85°C; shown together with one of the above |

## Security

- minus-gpudeck has no login. Put it behind your own access control (a reverse proxy
  or a network policy) if GPU usage and user names should not be visible to
  everyone on the network.
- The server sends its Prometheus credentials only to Prometheus, never to the
  browser.
- The process exporter publishes the program and script name of each process
  and drops all other arguments, because command lines often carry tokens.
- The process exporter needs the host's PID namespace to see GPU processes. It
  drops all Linux capabilities and uses a read-only file system.

## Development

```sh
make dev      # simulated data, restarts on change
make test     # node --test
node tools/fake-dcgm-exporter.js   # serves the simulated servers as dcgm-exporter and vLLM would, on :9400
```

```
server/     web server and Prometheus queries (no dependencies)
web/        the page: plain HTML, CSS and ES modules, no build step
exporter/   the process exporter
deploy/     Compose files, Kubernetes manifests, a systemd unit
tools/      a stand-in for dcgm-exporter and vLLM, for trying the pipeline without GPUs
```

### What has been tested

Tested with the built-in simulator and with a real Prometheus scraping the
stand-in exporter, which checks the queries, including the rates and latency
quantiles of the vLLM metrics. Not yet tested against a real dcgm-exporter, a
real vLLM server or GPU hardware. The vLLM metric names follow its
documentation; counters are matched with and without the `_total` suffix, and
the KV cache gauge also under its older name `vllm:gpu_cache_usage_perc`. If a
name or label differs on your servers, please open an issue.

## License

Apache-2.0. The bundled fonts are IBM Plex, under the SIL Open Font License;
see `web/fonts/`.
