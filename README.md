# minus-gpudeck

[한국어](README.ko.md)

A control deck for the GPUs in your servers. One screen shows every GPU server
by hostname, and for each GPU its load, memory, temperature and power, with
the processes that are using it.

![minus-gpudeck showing six GPU servers](docs/screenshot-en.png)

It reads the metrics you most likely already collect, from
[dcgm-exporter](https://github.com/NVIDIA/dcgm-exporter) through Prometheus.
It works the same for plain GPU servers and for GPU nodes of a Kubernetes
cluster; it shows servers and GPUs, not pods or namespaces.

- **Every GPU on one screen.** One dial per GPU, grouped by server hostname.
  The outer ring is utilization, the inner ring is memory, the bar underneath
  is temperature. A marker circles each dial, faster as the GPU works harder.
- **Focus on anything.** Click a server or a GPU and the large gauge on the
  left, the four traces under it and the process list follow.
- **What needs attention.** A GPU at or above 85°C pulses and is listed as
  hot. A GPU that holds memory while its utilization has stayed under 5% for
  30 minutes is listed as idle.
- **History.** Utilization, memory, temperature and power over 15 minutes to
  24 hours, for all servers, one server or one GPU.
- **Processes (optional).** PID, owner, command and memory per process, from a
  small exporter included here.
- **Runs offline.** No npm dependencies, no CDN, bundled fonts. The page
  requests nothing outside its own origin.
- English and Korean. Animation stops when the system asks for reduced motion.

![One GPU in focus](docs/screenshot-gpu-ko.png)

## Try it without GPUs

You need Node.js 20 or later. Nothing to install.

```sh
DATA_SOURCE=mock node server/index.js
# open http://localhost:8080
```

This shows six simulated servers with 36 GPUs.

## How it works

```
GPU server                               monitoring machine
┌──────────────────────────────┐         ┌──────────────────────────────┐
│ dcgm-exporter       :9400 ───┼────────▶│ Prometheus ◀── minus-gpudeck :8080 │◀── browser
│ process exporter    :9101 ───┼────────▶│                              │
│   (optional, included here)  │         └──────────────────────────────┘
└──────────────────────────────┘
```

minus-gpudeck only talks to Prometheus. It does not log in to the GPU servers and
keeps no data of its own.

| What you see | Where it comes from |
| --- | --- |
| Hostname, GPU index, model | dcgm-exporter labels `Hostname`, `gpu`, `modelName` |
| Utilization, memory, temperature, power | `DCGM_FI_DEV_GPU_UTIL`, `FB_USED`, `FB_FREE`, `GPU_TEMP`, `POWER_USAGE` |
| PID, owner, command, memory per process | the process exporter in `exporter/` (optional) |

dcgm-exporter reports each GPU but not the processes on it. Without the
process exporter everything else still works, and the process tab says what is
missing.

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

On **one machine that can reach them**, list the servers in
`deploy/compose/prometheus.yml`, then:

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
| Standby | No work and no memory held |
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
node tools/fake-dcgm-exporter.js   # serves the simulated servers as dcgm-exporter would, on :9400
```

```
server/     web server and Prometheus queries (no dependencies)
web/        the page: plain HTML, CSS and ES modules, no build step
exporter/   the process exporter
deploy/     Compose files, Kubernetes manifests, a systemd unit
tools/      a stand-in dcgm-exporter for trying the pipeline without GPUs
```

### What has been tested

Tested with the built-in simulator and with a real Prometheus scraping the
stand-in exporter. Not yet tested against a real dcgm-exporter or on GPU
hardware; if a label or a column differs on your servers, please open an
issue.

## License

Apache-2.0. The bundled fonts are IBM Plex and Chakra Petch, both under the
SIL Open Font License; see `web/fonts/`.
