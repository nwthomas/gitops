# Community dashboards

Made by other people. To update one, download its newest version and apply the changes below again.

| File | Source |
| --- | --- |
| `gpu.json` | [NVIDIA's DCGM exporter 4.10.0](https://github.com/NVIDIA/dcgm-exporter/blob/4.10.0/grafana/dcgm-exporter-dashboard.json) |
| `kubernetes-global.json` | [15757](https://grafana.com/grafana/dashboards/15757) |
| `kubernetes-namespaces.json` | [15758](https://grafana.com/grafana/dashboards/15758) |
| `kubernetes-nodes.json` | [15759](https://grafana.com/grafana/dashboards/15759) |
| `kubernetes-pods.json` | [15760](https://grafana.com/grafana/dashboards/15760) |
| `longhorn.json` | [16888](https://grafana.com/grafana/dashboards/16888) |
| `node-exporter.json` | [1860](https://grafana.com/grafana/dashboards/1860) |
| `postgres.json` | [20417](https://grafana.com/grafana/dashboards/20417) |
| `temporal.json` | [20528](https://grafana.com/grafana/dashboards/20528) |
| `traefik.json` | [17347](https://grafana.com/grafana/dashboards/17347) |
| `vllm.json` | [23991](https://grafana.com/grafana/dashboards/23991) |

## Changes

- All: `uid` is the file name, and panels use this repo's Prometheus data source.
- `postgres.json`: works out CPU use itself, instead of reading a recording rule that this cluster doesn't have.
- `temporal.json`: uses the metric and label names that Temporal 1.32 reports here.
- `vllm.json`: uses the current vLLM metric names, and drops two metrics that vLLM removed.
