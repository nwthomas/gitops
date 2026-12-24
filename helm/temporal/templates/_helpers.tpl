{{- define "temporal.selectorLabels" -}}
app.kubernetes.io/name: {{ . }}
app.kubernetes.io/part-of: temporal
{{- end }}

{{/* All three images run as the `temporal` user, uid 1000. */}}
{{- define "temporal.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile:
  type: RuntimeDefault
{{- end }}

{{- define "temporal.containerSecurityContext" -}}
allowPrivilegeEscalation: false
capabilities:
  drop: [ALL]
{{- end }}

{{/* One database setting, read from the sealed secret: list <variable> <key>. */}}
{{- define "temporal.databaseVariable" -}}
- name: {{ index . 0 }}
  valueFrom:
    secretKeyRef:
      name: temporal
      key: {{ index . 1 }}
{{- end }}

{{- define "temporal.databaseCaVolume" -}}
- name: database-ca
  secret:
    secretName: temporal
    items:
      - key: ca.crt
        path: ca.crt
{{- end }}
