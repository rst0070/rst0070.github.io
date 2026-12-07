{{- define "blog-ai-backend.fullname" -}}
{{- default "blog-ai-backend" .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- define "blog-ai-backend.labels" -}}
app.kubernetes.io/name: {{ default "blog-ai-backend" .Values.nameOverride }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end -}}
{{- define "blog-ai-backend.selector" -}}
app.kubernetes.io/name: {{ default "blog-ai-backend" .Values.nameOverride }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}
