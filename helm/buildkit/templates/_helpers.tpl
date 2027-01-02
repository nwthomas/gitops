{{- define "buildkit.labels" -}}
app.kubernetes.io/name: buildkit
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
