#!/usr/bin/env bash
set -euo pipefail

# Installs and registers a GitHub Actions Self-Hosted Runner on Linux (systemd).
# Usage:
#   ./scripts/setup-self-hosted-runner.sh [RUNNER_TOKEN]

REPO_URL="https://github.com/jestin-16/OpsPilot"
RUNNER_DIR="${HOME}/actions-runner"
RUNNER_VERSION="2.338.2"
RUNNER_TOKEN="${1:-}"

echo "=========================================================="
echo "  OpsPilot GitHub Actions Self-Hosted Runner Setup (Linux) "
echo "=========================================================="

mkdir -p "$RUNNER_DIR"
cd "$RUNNER_DIR"

if [ -z "$RUNNER_TOKEN" ]; then
  echo
  echo "Obtain a Linux x64 registration token from GitHub:"
  echo "  https://github.com/jestin-16/OpsPilot/settings/actions/runners/new?arch=x64&os=linux"
  echo
  read -r -p "Paste your GitHub Actions Runner Token: " RUNNER_TOKEN
fi

if [ -z "$RUNNER_TOKEN" ]; then
  echo "Error: Runner token cannot be empty." >&2
  exit 1
fi

PKG="actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz"
URL="https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/${PKG}"

if [ ! -f "$RUNNER_DIR/config.sh" ]; then
  echo "Downloading GitHub Actions Runner v${RUNNER_VERSION}..."
  curl -fsSL -o "$PKG" "$URL"
  tar xzf "$PKG"
  rm -f "$PKG"
fi

if [ -f "$RUNNER_DIR/.runner" ]; then
  echo "Removing existing runner configuration..."
  ./config.sh remove --token "$RUNNER_TOKEN" || true
fi

echo "Configuring Linux runner against ${REPO_URL}..."
./config.sh \
  --url "$REPO_URL" \
  --token "$RUNNER_TOKEN" \
  --name "$(hostname)-opspilot-linux" \
  --work "_work" \
  --labels "self-hosted,linux,x64,opspilot-prod" \
  --unattended \
  --replace

echo "Installing and starting systemd service (requires sudo)..."
if ! id -nG "$USER" | grep -qw docker; then
  echo "Adding $USER to docker group so the runner can run 'docker compose'..."
  sudo usermod -aG docker "$USER"
fi
sudo ./svc.sh install "$USER"
sudo ./svc.sh start

echo "Runner installed and active! Future pushes to 'main' will auto-deploy to this machine."
