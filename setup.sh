#!/usr/bin/env bash
# Development environment setup for nwthomas/gitops (Helm + ArgoCD + Terraform repo)
set -euo pipefail

HELM_VERSION="${HELM_VERSION:-v3.16.4}"
TF_VERSION="${TF_VERSION:-1.15.7}"

if ! command -v helm >/dev/null 2>&1; then
  echo "Installing helm ${HELM_VERSION}..."
  curl -fsSL "https://get.helm.sh/helm-${HELM_VERSION}-linux-amd64.tar.gz" | tar -xz -C /tmp
  install /tmp/linux-amd64/helm /usr/local/bin/helm
  rm -rf /tmp/linux-amd64
fi
helm version --short

if ! command -v terraform >/dev/null 2>&1; then
  echo "Installing terraform ${TF_VERSION}..."
  curl -fsSL "https://releases.hashicorp.com/terraform/${TF_VERSION}/terraform_${TF_VERSION}_linux_amd64.zip" -o /tmp/tf.zip
  if ! command -v unzip >/dev/null 2>&1; then
    apt-get update -qq && apt-get install -y -qq unzip
  fi
  unzip -o /tmp/tf.zip -d /tmp/tfbin >/dev/null
  install /tmp/tfbin/terraform /usr/local/bin/terraform
fi
terraform version

# Pre-initialize terraform providers (no backend) so offline validate works quickly
(cd terraform && terraform init -backend=false -input=false >/dev/null && echo "terraform providers initialized")
